// One generic table for synced records: every row a device made, keyed by (table, device-made id), holding its latest version.
// Idempotent: sending the same version again changes nothing; an older version never overwrites a newer one.
export const SCHEMA = [
  `create table if not exists sync_records (
     table_name  text        not null,
     id          text        not null,
     device      text        not null,
     payload     jsonb       not null,
     device_at   timestamptz not null,
     received_at timestamptz not null default now(),
     primary key (table_name, id)
   )`,
  `create index if not exists sync_records_received_idx on sync_records (received_at)`,
  // A sale (or refund, payment, cash movement) that arrives after that business day's Z report was made: the report changed after close.
  `alter table sync_records add column if not exists late boolean not null default false`,
  // Invoice numbers are a per-terminal series and must never repeat across devices.
  `create index if not exists sync_records_invoice_idx on sync_records ((payload->>'invoiceNo')) where table_name = 'orders'`,
]
