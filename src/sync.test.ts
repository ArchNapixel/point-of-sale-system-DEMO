import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db/db'
import { createBranch, createTerminal, createUser } from './db/setup'
import { openBusinessDay, openShift } from './db/shifts'
import { payOrder } from './db/orders'
import { payPractice } from './db/practice'
import { markPrinted, queuePrint, queuedPrints } from './db/print'
import { fingerprint, pendingChanges, setSyncConfig, syncNow } from './sync/sync'
import { addLine, emptyCart, type CartLine } from './lib/cart'

// A tiny in-memory localStorage for the test runner.
const store = new Map<string, string>()
globalThis.localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(), key: () => null, length: 0,
} as Storage

/** A fake server with the API's rules: latest version per (table, id), same version = unchanged, a clashing invoice number refused. */
function fakeServer() {
  const rows = new Map<string, { payload: string; at: string }>()
  const calls: { records: { table: string; id: string }[] }[] = []
  let down = false
  let status = 200
  const fetchImpl = (async (_url: string, init: { body: string }) => {
    if (down) throw new TypeError('Failed to fetch')
    if (status !== 200) return { ok: false, status, json: async () => ({}) }
    const body = JSON.parse(init.body)
    calls.push(body)
    let inserted = 0
    let updated = 0
    const conflicts: { id: string; invoiceNo: string }[] = []
    for (const r of body.records) {
      if (r.table === 'orders' && r.payload.invoiceNo) {
        const clash = [...rows].find(([key, v]) => key.startsWith('orders|') && key !== `orders|${r.id}` && JSON.parse(v.payload).invoiceNo === r.payload.invoiceNo)
        if (clash) { conflicts.push({ id: r.id, invoiceNo: r.payload.invoiceNo }); continue }
      }
      const key = `${r.table}|${r.id}`
      const old = rows.get(key)
      const payload = JSON.stringify(r.payload)
      if (!old) { rows.set(key, { payload, at: r.at }); inserted++ }
      else if (old.payload !== payload && r.at > old.at) { rows.set(key, { payload, at: r.at }); updated++ }
    }
    return { ok: true, status: 200, json: async () => ({ inserted, updated, unchanged: body.records.length - inserted - updated - conflicts.length, conflicts }) }
  }) as unknown as typeof fetch
  return { rows, calls, fetchImpl, setDown: (d: boolean) => { down = d }, setStatus: (s: number) => { status = s } }
}

let t1 = ''
let cashier = ''
let n = 0
const k = () => `k${++n}`
const line = (id: string, price = 10000): CartLine => ({ id, itemId: 'i', variantId: 'v', name: 'Latte', variantLabel: '', basePrice: price, mods: [], notes: [id], allergy: '', qty: 1 })
const sell = (id = 'a') => payOrder(t1, cashier, addLine(emptyCart(), line(id)), [{ method: 'cash', tendered: 10000 }], k())
const pendingKeys = async () => (await pendingChanges()).map((c) => `${c.table}|${c.id}`)

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  store.clear()
  setSyncConfig('http://api.test', 'secret')
  const b = (await createBranch('Main')).id
  t1 = (await createTerminal(b, 'Counter 1', 'T1')).id
  cashier = (await createUser('Cash', 'cashier', '1111')).id
  await openBusinessDay(b, cashier)
  await openShift(t1, cashier, { b1000: 2 })
})

describe('sync', () => {
  it('sends what is new, then nothing until something changes; a changed row (a void) is sent again', async () => {
    const s = fakeServer()
    const { order } = await sell()
    const first = await syncNow(s.fetchImpl)
    expect(first.sent).toBeGreaterThan(5)
    expect(s.rows.has(`orders|${order.id}`)).toBe(true)
    expect(await pendingChanges()).toEqual([])
    expect((await syncNow(s.fetchImpl)).sent).toBe(0)
    await db.orders.update(order.id, { status: 'void' })
    expect(await pendingKeys()).toEqual([`orders|${order.id}`])
    expect(await syncNow(s.fetchImpl)).toMatchObject({ sent: 1, updated: 1 })
    expect(JSON.parse(s.rows.get(`orders|${order.id}`)!.payload).status).toBe('void')
  })
  it('marks the outbox entries done once their rows are on the server', async () => {
    const s = fakeServer()
    await sell()
    expect(await db.outbox.where('synced').equals(0).count()).toBeGreaterThan(0)
    await syncNow(s.fetchImpl)
    expect(await db.outbox.where('synced').equals(0).count()).toBe(0)
  })
  it('offline or a server error: nothing is marked, the next attempt sends it, and resending makes no duplicates', async () => {
    const s = fakeServer()
    await sell()
    s.setDown(true)
    await expect(syncNow(s.fetchImpl)).rejects.toThrow(/Failed to fetch/)
    s.setDown(false)
    s.setStatus(500)
    await expect(syncNow(s.fetchImpl)).rejects.toThrow(/answered 500/)
    s.setStatus(401)
    await expect(syncNow(s.fetchImpl)).rejects.toThrow(/key is wrong/)
    expect((await pendingChanges()).length).toBeGreaterThan(0)
    s.setStatus(200)
    const first = await syncNow(s.fetchImpl)
    expect(first.inserted).toBe(first.sent)
    await db.syncState.clear() // the tablet forgot what it sent: everything goes again
    const twice = await syncNow(s.fetchImpl)
    expect(twice).toMatchObject({ inserted: 0, updated: 0 })
    expect(twice.unchanged).toBe(twice.sent)
  })
  it('an order whose invoice number another tablet already used is refused and stays unsent; the rest go through', async () => {
    const s = fakeServer()
    s.rows.set('orders|other-tablet', { payload: JSON.stringify({ invoiceNo: 'T1-000001' }), at: '2026-01-01T00:00:00Z' })
    const { order } = await sell()
    expect(order.invoiceNo).toBe('T1-000001')
    const r = await syncNow(s.fetchImpl)
    expect(r.conflicts).toEqual([{ id: order.id, invoiceNo: 'T1-000001' }])
    expect(await pendingKeys()).toEqual([`orders|${order.id}`])
    expect(r.more).toBe(false)
  })
  it('sends in batches and says when more is waiting', async () => {
    const s = fakeServer()
    for (let i = 0; i < 3; i++) await sell('x' + i)
    expect(await syncNow(s.fetchImpl, 10)).toMatchObject({ sent: 10, more: true })
    let more = true
    while (more) more = (await syncNow(s.fetchImpl, 10)).more
    expect(await pendingChanges()).toEqual([])
  })
  it('device-only data never leaves the tablet: practice sales, the outbox, the print queue, counters', async () => {
    const s = fakeServer()
    await db.users.update(cashier, { role: 'supervisor' })
    await payPractice(cashier, addLine(emptyCart(), line('p')), [{ method: 'cash', tendered: 10000 }])
    await queuePrint('o1', 'T1-000001')
    await sell()
    await syncNow(s.fetchImpl)
    const tables = new Set(s.calls.flatMap((c) => c.records.map((r) => r.table)))
    for (const t of ['practiceSales', 'outbox', 'printJobs', 'syncState', 'counters']) expect(tables.has(t)).toBe(false)
    expect(tables.has('orders')).toBe(true)
  })
  it('needs an address and a key', async () => {
    setSyncConfig('', '')
    await expect(syncNow(fakeServer().fetchImpl)).rejects.toThrow(/not set up/)
  })
  it('the fingerprint changes when a row changes', () => {
    expect(fingerprint('{"a":1}')).toBe(fingerprint('{"a":1}'))
    expect(fingerprint('{"a":1}')).not.toBe(fingerprint('{"a":2}'))
  })
})

describe('print queue', () => {
  it('a print stays queued until someone confirms it came out; retrying counts attempts', async () => {
    await queuePrint('o1', 'T1-000001 Mark')
    await queuePrint('o1', 'T1-000001 Mark') // paper ran out, tried again
    expect(await queuedPrints()).toMatchObject([{ ref: 'o1', attempts: 2, status: 'queued' }])
    await markPrinted('o1')
    expect(await queuedPrints()).toEqual([])
    expect(await db.printJobs.count()).toBe(1) // kept as history
  })
})
