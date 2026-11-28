import { db } from '../db/db'
import { newId } from '../lib/id'

// Offline-first: every sale is saved on the device first. This sends what changed to the API (Hono + Neon) when there is a connection.
// It never blocks a sale: if the network or the server is down, nothing is lost and the next attempt sends it.

/** Tables that go to the server. Device-only tables (the outbox itself, sync state, practice sales, print queue, counters) stay here. */
export const SYNC_TABLES = [
  'branches', 'terminals', 'users', 'settings', 'auditLog', 'businessDays', 'shifts', 'cashCounts', 'categories', 'items', 'variants',
  'modifierGroups', 'modifiers', 'heldCarts', 'orders', 'payments', 'discountLog', 'invoicePrints', 'queueItems', 'queueEvents', 'approvals',
  'refunds', 'remakes', 'cashMovements', 'promos', 'promoUses', 'zReports', 'timeEntries', 'ingredients', 'recipes', 'stockMoves', 'suppliers',
  'purchaseOrders', 'receipts', 'stockCounts', 'cafeTables', 'tabs', 'bills', 'preOrders', 'deposits', 'channels', 'channelPrices',
  'channelPayouts', 'channelChecks', 'customers', 'loyaltyLedger', 'giftCards', 'giftCardTx', 'accounts', 'accountTx',
] as const

const CONFIG = { url: 'pos-sync-url', key: 'pos-sync-key', device: 'pos-device-id', last: 'pos-sync-last' }
// Address and key are built into the app (vite.config.ts), so tablets sync with no setup. A value saved on the device (tests) wins.
// ponytail: one shared key, readable by anyone who opens the site; swap for per-device tokens issued at staff sign-in before real use.
export const syncConfig = () => ({
  url: (localStorage.getItem(CONFIG.url) ?? import.meta.env.VITE_SYNC_URL ?? '').replace(/\/+$/, ''),
  key: localStorage.getItem(CONFIG.key) ?? import.meta.env.VITE_SYNC_KEY ?? '',
})
export function setSyncConfig(url: string, key: string) {
  localStorage.setItem(CONFIG.url, url.trim())
  localStorage.setItem(CONFIG.key, key.trim())
}
/** A stable id for this browser, so the server can tell which tablet sent what. */
export function deviceId() {
  let id = localStorage.getItem(CONFIG.device)
  if (!id) { id = newId(); localStorage.setItem(CONFIG.device, id) }
  return id
}
export const lastSyncAt = () => localStorage.getItem(CONFIG.last)

/** FNV-1a: a cheap fingerprint of a row, to notice that it changed since it was last sent. */
export function fingerprint(s: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return (h >>> 0).toString(16) + ':' + s.length
}

const keyOf = (row: Record<string, unknown>, path: string | string[] | null) =>
  Array.isArray(path) ? path.map((p) => String(row[p])).join('|') : String(row[path ?? 'id'])

type Change = { table: string; id: string; payload: Record<string, unknown>; hash: string }

/** Every row that is new or changed since it was last sent (a void, a verified payment, a closed shift all count as changes). */
export async function pendingChanges(limit = Infinity): Promise<Change[]> {
  const sent = new Map((await db.syncState.toArray()).map((s) => [s.key, s.hash]))
  const out: Change[] = []
  for (const table of SYNC_TABLES) {
    const t = db.table(table)
    const path = t.schema.primKey.keyPath as string | string[] | null
    for (const row of await t.toArray()) {
      const id = keyOf(row, path)
      const hash = fingerprint(JSON.stringify(row))
      if (sent.get(`${table}|${id}`) !== hash) out.push({ table, id, payload: row, hash })
      if (out.length >= limit) return out
    }
  }
  return out
}

export type SyncResult = { sent: number; inserted: number; updated: number; unchanged: number; conflicts: { id: string; invoiceNo: string }[]; more: boolean }

/**
 * Sends up to `batch` changed rows, oldest tables first. A record the server accepted (new, updated or already the same) is marked as sent.
 * An order the server refused because its invoice number clashes with another device stays unsent and is returned in `conflicts`.
 * Throws on a network or server error; nothing is marked, so the next attempt sends it again (the server ignores what it already has).
 */
export async function syncNow(fetchImpl: typeof fetch = fetch, batch = 200): Promise<SyncResult> {
  const { url, key } = syncConfig()
  if (!url || !key) throw new Error('Sync is not set up. Enter the API address and key in Settings.')
  const changes = await pendingChanges(batch)
  if (changes.length === 0) return { sent: 0, inserted: 0, updated: 0, unchanged: 0, conflicts: [], more: false }
  const now = new Date().toISOString()
  const res = await fetchImpl(`${url}/sync`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ device: deviceId(), records: changes.map((c) => ({ table: c.table, id: c.id, at: now, payload: c.payload })) }),
  })
  if (!res.ok) throw new Error(res.status === 401 ? 'The sync key is wrong. Check it in Settings.' : `The server answered ${res.status}. It will try again.`)
  const r = (await res.json()) as Omit<SyncResult, 'sent' | 'more'>
  const refused = new Set(r.conflicts.map((c) => `orders|${c.id}`))
  const done = changes.filter((c) => !refused.has(`${c.table}|${c.id}`))
  await db.transaction('rw', db.syncState, db.outbox, async () => {
    await db.syncState.bulkPut(done.map((c) => ({ key: `${c.table}|${c.id}`, hash: c.hash, at: now })))
    // The outbox recorded each new row as it was made; once its row is on the server, the entry is done.
    const ids = new Set(done.map((c) => c.id))
    await db.outbox.where('synced').equals(0).and((o) => ids.has(o.recordId)).modify({ synced: 1 })
  })
  localStorage.setItem(CONFIG.last, now)
  // more = another batch is waiting (a conflict alone does not count: it needs a person, not a retry)
  return { sent: done.length, ...r, more: changes.length === batch && done.length > 0 }
}
