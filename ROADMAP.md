# DEMO POS — Roadmap

Derived from section 19 of [CAFE_WORKFLOW.md](CAFE_WORKFLOW.md). Phase 1 alone is a convincing demo; Phases 2–3 make it feel built by someone who has worked in a café.

**How we work:** one part at a time. Each part ends in something you can open and try, with a test for any money/tax/stock logic. Check items off as they ship; don't start the next part until the current one is approved. Every part is labelled like `1C` (phase 1, part C).

## Phase 0 — Foundations ✅
- [x] Choose stack and record it in [CLAUDE.md](CLAUDE.md)
- [x] Project scaffold and test runner (no seed data; data is entered by hand)
- [x] Core entities: Branch, Terminal, User, Role, Permission, Settings
- [x] Money as integer centavos; device UUIDs; AuditLog helper; DEMO receipt footer

## Phase 1 — Core sale

### 1A — Setup and sign-in
Because there is no seed data, you need screens to enter it.
- [x] App shell and navigation (tablet-friendly)
- [x] Add/edit branch, terminal (with invoice prefix like `T1`) and users with a role and PIN
- [x] Settings screen (VAT on/off, float, tolerance, cutoff hour)
- [x] PIN sign-in and sign-out (first run creates the owner)
- [x] Hide screens a role can't use (Setup and Settings are owner-only; add new screens to the tab list in App.tsx)

### 1B — Business day and shift open
- [x] Open the business day for the branch (supervisor)
- [x] Open a shift on a terminal; count the float by denomination
- [x] Flag a gap against last close; block a new shift while the prior one is unclosed
- [x] Nobody can sell without an open day and shift (`getSellContext`, used by the order screen in 1E)

### 1C — Menu: categories, items, variants
- [x] Categories and items, archive instead of delete
- [x] Variants (size, hot/iced) that set the price
- [x] Sold-out toggle

### 1D — Menu: modifiers
- [x] Modifier groups (required, min/max pick)
- [x] Modifier prices per variant, "first N free", ₱0 modifiers (no ice, sugar level)

### 1E — Order screen (cart)
- [x] Order type: dine-in, takeout, pickup
- [x] Add items; required modifier prompts; live line price
- [x] Note chips, duplicate line, easy minus, undo last add
- [x] Customer name or table, hold a cart and pick it back up; order number counter built (`nextOrderNumber`), the number is given at payment in 1F
- [x] Prices copied onto each order line

### 1F — Cash payment (first complete sale)
- [x] Cash tendered, change shown large, quick buttons (exact, ₱100, ₱500, ₱1,000)
- [x] Save a paid order and show it on a simple order list (Orders tab)
- [x] Order stays unpaid until payment lines add up to the total (a cart is saved as an order only once paid)

### 1G — Other payments
- [x] GCash/Maya: reference number, Pending verification, duplicate reference rejected
- [x] Card: approval code and last 4 digits
- [x] Split tender and partial payment

### 1H — Senior/PWD discount
- [x] VAT-aware formula picked by the store setting
- [x] Tick which lines belong to the ID holder; capture name and ID number
- [x] One statutory discount per purchase (lower-price-wins against promos: built in 2D)
- [x] Discount log with repeat-ID flag

### 1I — Invoices
- [x] Unbroken per-terminal number series
- [x] VATable, VAT-exempt and discount lines; non-VAT variant
- [x] Printable receipt with the DEMO footer; buyer name/TIN
- [x] Reprint marked REPRINT and logged; search past sales

### 1J — Bar queue
- [x] Tickets split by station, per-item status
- [x] Wait estimate at the cashier, rush flag
- [x] Cup labels; allergy notes in loud style

### 1K — Shift close
- [x] Blind drawer count by denomination
- [x] Expected vs counted, over/short, note past tolerance
- [x] One recount, both counts logged

**Demo moments:** senior latte → ₱120 · duplicate GCash reference rejected · blind count with over/short

## Phase 2 — Control

### 2A — Approvals and limits
- [x] Supervisor PIN prompt; approvals logged by PIN, terminal and time
- [x] Self-approval flagged; per-role limits

### 2B — Voids, refunds, remakes, comps
- [x] Line void, order void, refund (partial/later-day/other method), remake, comp
- [x] Fixed reason codes plus "Other" with a note

### 2C — Cash movements
- [x] Cash drops, paid-outs, paid-ins, no-sale opens (reason, logged)
- [x] Expected drawer cash includes them

### 2D — Promos
- [x] Time windows, min-spend recheck, B1T1, single-use codes, employee discount

### 2E — Day close and reports
- [x] Day-close checklist (blocks on open tabs, held carts, pending GCash, open shifts)
- [x] X / Z reports
- [x] Owner dashboard: net sales, over/short, voids/refunds/comps/no-sales, senior/PWD log, payment breakdown

### 2F — Staff extras
- [x] Fast user switch, auto-lock, PIN reset by owner
- [x] Clock-in/out hours export

**Demo moments:** void-after-payment needing a PIN · day close blocked by an open tab

## Phase 3 — Inventory

### 3A — Ingredients and units
- [x] Ingredients, base units, conversions (pump→ml, kg→g)

### 3B — Recipes
- [x] Recipes per variant; modifier deltas (add/remove/replace); takeout-only packaging

### 3C — Stock ledger and waste
- [x] Ledger (sale, receive, waste, transfer, production, count adjustment); negative stock allowed + alert
- [x] Waste screen with reason codes
- [x] Auto-disable modifiers when an ingredient runs out

### 3D — Purchasing
- [x] Suppliers, purchase orders, receiving (short/rejected/no-PO), weighted average cost

### 3E — Counts and variance
- [x] Blind stock count; variance report in units and pesos
- [x] Cup-count variance; cost per drink and margin

**Demo moments:** oat milk runs out → modifier disabled · cup-count variance flags a missing sale

## Phase 4 — Extras

### 4A — Tables and tabs
- [x] Tables, open tabs, move/merge, transfer at shift change
- [x] Split bill (item/seat/even/custom/fraction), superseded bills, walkout

### 4B — Pre-orders and delivery
- [x] Pre-orders with deposits, bulk-order timeline
- [x] Delivery channels with per-channel prices and commission %

### 4C — Customers and loyalty
- [x] Customers (consent), stamps/points with reversal on refund, gift cards
- [x] Data-privacy delete/anonymize

### 4D — Offline and sync
- [x] Outbox sync to the Hono API + Neon, idempotent, no duplicates
- [x] Per-terminal series across sync, late-sync flagging, print queue with retry

### 4E — Misc
- [x] Training mode, service charge, tips report, charge accounts

### 4F — Pull sync (shared data down to tablets)
- [ ] `GET /sync/changes?since=` returns records received after a cursor; tablets pull on the same timer as push and store a pull cursor
- [ ] Pull only shared data: branches, users, settings, categories, items, variants, modifier groups/modifiers, promos, channels/channel prices, ingredients, recipes, customers, accounts. Sales, payments, shifts, stock moves and audit stay device-made (push only)
- [ ] Last-write-wins by `device_at`; a pulled record never overwrites a newer local edit that is still in the outbox
- [ ] Records from this device are skipped on pull (no echo); pulled rows are not queued back to the outbox
- [ ] Test: menu item made on tablet A appears on tablet B; an older pulled price does not overwrite a newer local one

**Demo moments:** cake split three ways · offline sale syncs with no duplicate · price changed on one tablet shows on the other branch

## Out of scope
Payroll, real BIR registration/accreditation, foreign currency, live delivery-app integrations (orders are keyed in by staff).
