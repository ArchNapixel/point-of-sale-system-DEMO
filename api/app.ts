import { timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { sql } from './db.ts'

export const app = new Hono()

// The app is a website on another origin (Vite dev server, or the static host). Only the origins listed may call this API.
app.use('*', cors({ origin: (o) => ((process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:4173').split(',').map((x) => x.trim()).includes(o) ? o : null), allowHeaders: ['authorization', 'content-type'], allowMethods: ['GET', 'POST'] }))

const MAX_RECORDS = 500
const NAME = /^[A-Za-z][A-Za-z0-9]{0,40}$/ // a table name from the app, never run as SQL: it is only stored as text

function authorised(header: string | undefined) {
  const key = process.env.SYNC_API_KEY
  if (!key || !header?.startsWith('Bearer ')) return false
  const a = Buffer.from(header.slice(7))
  const b = Buffer.from(key)
  return a.length === b.length && timingSafeEqual(a, b)
}

app.get('/health', (c) => c.json({ ok: true }))

// Proves the API can reach Neon. Shows no secrets.
app.get('/health/db', async (c) => {
  const [row] = await sql().query('select now() as time, current_database() as database')
  return c.json({ ok: true, database: row.database, time: row.time })
})

type Rec = { table: string; id: string; at: string; payload: Record<string, unknown> }

// Money records whose business day may already be closed on the server.
const DATED = ['orders', 'payments', 'refunds', 'cashMovements']

/**
 * Devices push the records they made or changed. Each (table, id) holds its latest version: the same version again changes nothing
 * (a retry or double send is harmless) and an older version never overwrites a newer one.
 * An order whose invoice number another order already holds is refused and listed in `conflicts` (two tablets set up with the same prefix).
 * A money record dated a business day whose Z report already arrived is stored but flagged `late`.
 */
app.post('/sync', async (c) => {
  if (!authorised(c.req.header('authorization'))) return c.json({ error: 'unauthorised' }, 401)
  const body = (await c.req.json().catch(() => null)) as { device?: string; records?: Rec[] } | null
  if (!body || typeof body.device !== 'string' || !body.device.trim() || !Array.isArray(body.records)) return c.json({ error: 'expected { device, records[] }' }, 400)
  if (body.records.length > MAX_RECORDS) return c.json({ error: `at most ${MAX_RECORDS} records per request` }, 413)
  for (const r of body.records) {
    if (!r || !NAME.test(r.table) || typeof r.id !== 'string' || !r.id || r.id.length > 64 || Number.isNaN(Date.parse(r.at)) || typeof r.payload !== 'object' || r.payload === null) {
      return c.json({ error: 'a record is missing table, id, at or payload' }, 400)
    }
  }
  if (body.records.length === 0) return c.json({ inserted: 0, updated: 0, unchanged: 0, conflicts: [] })
  const db = sql()

  // Invoice numbers: refuse one that a different order already holds (on the server or earlier in this batch).
  const orders = body.records.filter((r) => r.table === 'orders' && typeof r.payload.invoiceNo === 'string' && r.payload.invoiceNo)
  const taken = new Map<string, string>()
  if (orders.length > 0) {
    const rows = await db.query(`select id, payload->>'invoiceNo' as inv from sync_records where table_name = 'orders' and payload->>'invoiceNo' = any($1)`, [orders.map((o) => o.payload.invoiceNo as string)])
    for (const row of rows) taken.set(row.inv as string, row.id as string)
  }
  const conflicts: { id: string; invoiceNo: string }[] = []
  const ok = body.records.filter((r) => {
    if (r.table !== 'orders' || typeof r.payload.invoiceNo !== 'string' || !r.payload.invoiceNo) return true
    const holder = taken.get(r.payload.invoiceNo)
    if (holder && holder !== r.id) { conflicts.push({ id: r.id, invoiceNo: r.payload.invoiceNo }); return false }
    taken.set(r.payload.invoiceNo, r.id)
    return true
  })

  const results = ok.length === 0 ? [] : await db.transaction((tx) =>
    ok.map((r) => {
      const date = DATED.includes(r.table) && typeof r.payload.businessDate === 'string' ? r.payload.businessDate : null
      return tx`insert into sync_records (table_name, id, device, payload, device_at, late)
        values (${r.table}, ${r.id}, ${body.device!.trim()}, ${JSON.stringify(r.payload)}::jsonb, ${r.at},
                ${date}::text is not null and exists (select 1 from sync_records z where z.table_name = 'zReports' and z.payload->>'date' = ${date}::text))
        on conflict (table_name, id) do update
          set payload = excluded.payload, device = excluded.device, device_at = excluded.device_at, received_at = now()
          where excluded.device_at > sync_records.device_at and sync_records.payload is distinct from excluded.payload
        returning (xmax = 0) as inserted`
    }),
  )
  const inserted = results.filter((rows) => rows.length > 0 && rows[0].inserted).length
  const updated = results.filter((rows) => rows.length > 0 && !rows[0].inserted).length
  return c.json({ inserted, updated, unchanged: ok.length - inserted - updated, conflicts })
})

// Records that arrived after their business day was closed: the Z report for that day changed after close.
app.get('/sync/late', async (c) => {
  if (!authorised(c.req.header('authorization'))) return c.json({ error: 'unauthorised' }, 401)
  const rows = await sql().query(`select table_name, id, device, payload->>'businessDate' as business_date, received_at from sync_records where late order by received_at desc limit 200`)
  return c.json({ late: rows })
})

// What the server holds, by table (for checking a sync worked).
app.get('/sync/summary', async (c) => {
  if (!authorised(c.req.header('authorization'))) return c.json({ error: 'unauthorised' }, 401)
  const rows = await sql().query('select table_name, count(*)::int as n from sync_records group by table_name order by table_name')
  return c.json({ tables: rows })
})
