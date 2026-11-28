import { useEffect, useState } from 'react'
import { lastSyncAt, syncConfig, syncNow } from './sync'

export type SyncStatus = { state: 'off' | 'ok' | 'offline' | 'error'; at?: string | null; message?: string; conflicts?: number }

/**
 * Sends changes every 30 seconds and whenever the connection comes back. Runs in the background only: a failure shows in the header
 * and is retried; it never stops a sale.
 */
export function useSync(active: boolean): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>({ state: 'off' })
  useEffect(() => {
    if (!active) return
    let running = false
    const tick = async () => {
      if (running) return
      if (!syncConfig().url || !syncConfig().key) return setStatus({ state: 'off' })
      if (!navigator.onLine) return setStatus({ state: 'offline', at: lastSyncAt() })
      running = true
      try {
        let r = await syncNow()
        for (let i = 0; r.more && i < 20; i++) r = await syncNow() // drain a backlog after a long time offline
        setStatus({ state: 'ok', at: lastSyncAt(), conflicts: r.conflicts.length })
      } catch (e) {
        setStatus({ state: navigator.onLine ? 'error' : 'offline', at: lastSyncAt(), message: (e as Error).message })
      } finally {
        running = false
      }
    }
    void tick()
    const t = setInterval(tick, 30_000)
    window.addEventListener('online', tick)
    return () => { clearInterval(t); window.removeEventListener('online', tick) }
  }, [active])
  return status
}
