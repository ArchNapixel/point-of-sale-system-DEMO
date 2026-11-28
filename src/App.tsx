import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  Banknote, Bike, BookUser, CalendarClock, ChartColumn, ChefHat, ClipboardList, Clock3, Coffee, GraduationCap,
  Package, ReceiptText, Settings as SettingsIcon, ShoppingCart, Tag, Trash2, Users, Wrench, type LucideIcon,
} from 'lucide-react'
import { getSetting } from './db/settings'
import LockScreen from './LockScreen'
import { useSync } from './sync/useSync'
import Clock from './screens/Clock'
import Inventory from './screens/Inventory'
import Waste from './screens/Waste'
import Tabs from './screens/Tabs'
import PreOrders from './screens/PreOrders'
import Channels from './screens/Channels'
import Customers from './screens/Customers'
import Training from './screens/Training'
import Accounts from './screens/Accounts'
import { negativeStock } from './db/stock'
import { useAuth } from './auth'
import Login from './Login'
import Settings from './screens/Settings'
import Setup from './screens/Setup'
import { can } from './lib/roles'
import { DEMO_FOOTER } from './lib/receipt'

import Shift from './screens/Shift'
import Menu from './screens/Menu'
import Order from './screens/Order'
import Orders from './screens/Orders'
import Queue from './screens/Queue'
import Promos from './screens/Promos'
import Reports from './screens/Reports'

type Tab = 'shift' | 'order' | 'tabs' | 'preorders' | 'customers' | 'training' | 'orders' | 'queue' | 'promos' | 'reports' | 'channels' | 'accounts' | 'clock' | 'inventory' | 'waste' | 'menu' | 'setup' | 'settings'

export default function App() {
  const { user, ready, locked, lock, logout } = useAuth()
  const [tab, setTab] = useState<Tab>('shift')
  const lockMinutes = useLiveQuery(() => getSetting('autoLockMinutes'), [])
  const negative = useLiveQuery(() => negativeStock(), [])
  const sync = useSync(!!user)

  // Auto-lock: any touch or key restarts the timer. When it runs out the screen asks for a PIN; the cart is kept.
  useEffect(() => {
    if (!user || locked || !lockMinutes) return
    let t = setTimeout(lock, lockMinutes * 60_000)
    const reset = () => { clearTimeout(t); t = setTimeout(lock, lockMinutes * 60_000) }
    const events = ['pointerdown', 'keydown']
    events.forEach((e) => window.addEventListener(e, reset))
    return () => { clearTimeout(t); events.forEach((e) => window.removeEventListener(e, reset)) }
  }, [user?.id, locked, lockMinutes, lock])

  if (!ready) return null
  if (!user) return <Login />
  if (locked) return <LockScreen />

  // Screens a role can't use are not shown at all. Add new screens here as they ship.
  // Listed in sidebar order; a group with no visible tabs is not shown.
  const tabs: { id: Tab; label: string; group: string }[] = []
  const add = (ok: boolean, group: string, id: Tab, label: string) => { if (ok) tabs.push({ id, label, group }) }
  const icons: Record<Tab, LucideIcon> = {
    order: ShoppingCart, orders: ReceiptText, tabs: ClipboardList, preorders: CalendarClock, customers: Users,
    queue: ChefHat, waste: Trash2, shift: Banknote, clock: Clock3, training: GraduationCap,
    reports: ChartColumn, accounts: BookUser, channels: Bike, promos: Tag, menu: Coffee, inventory: Package,
    setup: Wrench, settings: SettingsIcon,
  }
  const r = user.role
  add(can(r, 'sell'), 'Sell', 'order', 'Order')
  add(can(r, 'sell'), 'Sell', 'orders', 'Orders')
  add(can(r, 'sell'), 'Sell', 'tabs', 'Tabs')
  add(can(r, 'sell'), 'Sell', 'preorders', 'Pre-orders')
  add(can(r, 'sell'), 'Sell', 'customers', 'Customers')
  add(can(r, 'viewQueue'), 'Kitchen', 'queue', 'Queue')
  add(can(r, 'viewQueue') || can(r, 'editStock'), 'Kitchen', 'waste', 'Waste')
  add(can(r, 'openShift') || can(r, 'openDay'), 'Shift', 'shift', 'Shift')
  add(true, 'Shift', 'clock', 'Clock')
  add(can(r, 'trainingOnly') || can(r, 'approve'), 'Shift', 'training', 'Training')
  add(can(r, 'viewReports'), 'Back office', 'reports', 'Reports')
  add(can(r, 'viewReports'), 'Back office', 'accounts', 'Charge accounts')
  add(can(r, 'viewReports'), 'Back office', 'channels', 'Delivery apps')
  add(can(r, 'editPrices'), 'Back office', 'promos', 'Promos')
  add(can(r, 'editPrices') || can(r, 'markSoldOut'), 'Back office', 'menu', 'Menu')
  add(can(r, 'editStock'), 'Back office', 'inventory', 'Inventory')
  add(can(r, 'manageSetup'), 'Admin', 'setup', 'Setup')
  add(can(r, 'manageSetup'), 'Admin', 'settings', 'Settings')
  const groups = [...new Set(tabs.map((t) => t.group))]
  const current = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id

  return (
    <>
      <header className="shell">
        <div className="topbar">
          <strong className="brand">DEMO POS</strong>
          {negative && negative.length > 0 && can(user.role, 'editStock') && (
            <button className="warn" onClick={() => setTab('inventory')}>⚠ {negative.length} ingredient(s) below zero</button>
          )}
          {sync.state !== 'off' && (
            <small className="sync" role="status" title={sync.message ?? ''}>
              {sync.state === 'ok' ? `Synced ${sync.at ? new Date(sync.at).toLocaleTimeString('en-PH', { timeStyle: 'short' }) : ''}` : sync.state === 'offline' ? 'Offline: saved on this tablet' : 'Sync problem: will retry'}
              {!!sync.conflicts && ` · ${sync.conflicts} invoice number clash(es)`}
            </small>
          )}
          <div className="user">
            <span className="who">
              <span className="name">{user.name}</span>
              <span className="role">{user.role}</span>
            </span>
            <button onClick={lock}>Switch user</button>
            <button onClick={logout}>Sign out</button>
          </div>
        </div>
      </header>
      <div className="layout">
      <nav aria-label="Main" className="side">
        {groups.map((g) => (
          <section key={g} aria-label={g}>
            <h3>{g}</h3>
            {tabs.filter((t) => t.group === g).map((t) => {
              const Icon = icons[t.id]
              return (
                <button key={t.id} aria-current={t.id === current ? 'page' : undefined} onClick={() => setTab(t.id)}>
                  <Icon size={18} aria-hidden="true" />{t.label}
                </button>
              )
            })}
          </section>
        ))}
      </nav>
      <main className={current === 'order' || current === 'training' ? 'wide' : undefined}>
        {!current && <p>Nothing here for your role yet.</p>}
        {current === 'shift' && <Shift />}
        {current === 'order' && <Order />}
        {current === 'tabs' && <Tabs onGo={() => setTab('order')} />}
        {current === 'preorders' && <PreOrders onGo={() => setTab('order')} />}
        {current === 'channels' && <Channels />}
        {current === 'customers' && <Customers />}
        {current === 'training' && <Training />}
        {current === 'accounts' && <Accounts />}
        {current === 'orders' && <Orders />}
        {current === 'queue' && <Queue />}
        {current === 'promos' && <Promos />}
        {current === 'reports' && <Reports />}
        {current === 'clock' && <Clock />}
        {current === 'inventory' && <Inventory />}
        {current === 'waste' && <Waste />}
        {current === 'menu' && <Menu />}
        {current === 'setup' && <Setup />}
        {current === 'settings' && <Settings />}
      </main>
      </div>
      <footer><small>{DEMO_FOOTER}</small></footer>
    </>
  )
}
