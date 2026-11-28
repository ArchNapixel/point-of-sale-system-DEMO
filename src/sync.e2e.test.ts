// End-to-end: the real sync client against the running API and Neon. Skipped by a plain `npm test` (no .env.local loaded).
// Run: npm run api:dev (in another terminal), then  npm run test:e2e
// It cleans up every row it wrote, and never prints a connection string or key.
import 'fake-indexeddb/auto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { neon } from '@neondatabase/serverless'
import { db } from './db/db'
import { createBranch, createTerminal, createUser } from './db/setup'
import { openBusinessDay, openShift } from './db/shifts'
import { payOrder } from './db/orders'
import { deviceId, setSyncConfig, syncNow } from './sync/sync'
import { addLine, emptyCart } from './lib/cart'

// node --env-file=.env.local loads these; the app's own tsconfig has no Node types, so read them loosely.
const env = ((globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}) as Record<string, string>
const on = !!env.SYNC_API_KEY && !!env.DATABASE_URL
const API = env.SYNC_URL ?? 'http://localhost:8787'
const store = new Map<string, string>()
globalThis.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0 } as Storage
const post = (body: unknown) => fetch(`${API}/sync`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.SYNC_API_KEY}` }, body: JSON.stringify(body) }).then((r) => r.json())
const get = (path: string) => fetch(`${API}${path}`, { headers: { authorization: `Bearer ${env.SYNC_API_KEY}` } }).then((r) => r.json())

describe.skipIf(!on)('sync against the real API and Neon', () => {
  let t1 = ''
  let cashier = ''
  const devices: string[] = []
  beforeAll(async () => {
    setSyncConfig(API, env.SYNC_API_KEY)
    devices.push(deviceId(), 'e2e-other-tablet')
    const b = (await createBranch('E2E')).id
    t1 = (await createTerminal(b, 'Counter 1', 'E2E')).id
    cashier = (await createUser('E2E', 'cashier', '1111')).id
    await openBusinessDay(b, cashier)
    await openShift(t1, cashier, { b1000: 2 })
  })
  afterAll(async () => {
    if (!on) return
    try {
      const rows = await neon(env.DATABASE_URL).query('delete from sync_records where device = any($1) returning id', [devices])
      console.log(`cleaned up ${rows.length} test rows`)
    } catch (e) {
      console.log(`cleanup failed (${(e as Error).name}); delete rows for devices ${devices.join(', ')} by hand`) // never print the message: it can contain the connection string
    }
  })

  it('a sale reaches Neon, a later void updates it, and a resend changes nothing', async () => {
    const line = { id: 'a', itemId: 'i', variantId: 'v', name: 'Latte', variantLabel: '', basePrice: 16800, mods: [], notes: [], allergy: '', qty: 1 }
    const { order } = await payOrder(t1, cashier, addLine(emptyCart(), line), [{ method: 'cash', tendered: 20000 }], 'e2e-1')
    let r = await syncNow()
    while (r.more) r = await syncNow()
    console.log('first sync', JSON.stringify(r))
    expect(r.conflicts).toEqual([])
    const summary = await get('/sync/summary')
    expect(summary.tables.some((t: { table_name: string; n: number }) => t.table_name === 'orders' && t.n >= 1)).toBe(true)
    await db.orders.update(order.id, { status: 'void' })
    const v = await syncNow()
    console.log('after void', JSON.stringify(v))
    expect(v).toMatchObject({ sent: 1, updated: 1 })
    await db.syncState.clear()
    let again = await syncNow()
    let unchanged = again.unchanged
    while (again.more) { again = await syncNow(); unchanged += again.unchanged }
    console.log('resend everything', JSON.stringify(again))
    expect(again.inserted + again.updated).toBe(0)
    expect(unchanged).toBeGreaterThan(0)
  })

  it('another tablet using the same invoice number is refused', async () => {
    const r = await post({ device: 'e2e-other-tablet', records: [{ table: 'orders', id: crypto.randomUUID(), at: new Date().toISOString(), payload: { invoiceNo: 'E2E-000001', businessDate: '2026-01-01' } }] })
    console.log('clashing invoice', JSON.stringify(r))
    expect(r.conflicts).toHaveLength(1)
  })

  it('a sale arriving after its day’s Z report is stored and flagged late', async () => {
    const date = '2001-02-03'
    await post({ device: 'e2e-other-tablet', records: [{ table: 'zReports', id: crypto.randomUUID(), at: new Date().toISOString(), payload: { date } }] })
    const id = crypto.randomUUID()
    const r = await post({ device: 'e2e-other-tablet', records: [{ table: 'orders', id, at: new Date().toISOString(), payload: { businessDate: date, invoiceNo: 'E2E-LATE-1' } }] })
    expect(r.inserted).toBe(1)
    const late = await get('/sync/late')
    console.log('late', JSON.stringify(late.late.filter((x: { id: string }) => x.id === id)))
    expect(late.late.some((x: { id: string }) => x.id === id)).toBe(true)
  })
})
