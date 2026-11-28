import { db, type PrintJob } from './db'
import { newId } from '../lib/id'

/**
 * Browser printing cannot tell whether paper came out. So every invoice print is a job that stays in the queue until a person
 * confirms it printed. If the printer jammed or ran out mid-rush, the sale is already saved and the print waits for a retry.
 */
export async function queuePrint(ref: string, label: string): Promise<PrintJob> {
  const open = (await db.printJobs.where('ref').equals(ref).toArray()).find((j) => j.status === 'queued')
  const now = new Date().toISOString()
  if (open) {
    await db.printJobs.update(open.id, { attempts: open.attempts + 1, lastAt: now })
    return { ...open, attempts: open.attempts + 1, lastAt: now }
  }
  const job: PrintJob = { id: newId(), kind: 'invoice', ref, label, status: 'queued', attempts: 1, at: now, lastAt: now }
  await db.printJobs.add(job)
  return job
}

/** Someone saw it come out. */
export const markPrinted = (ref: string) => db.printJobs.where('ref').equals(ref).and((j) => j.status === 'queued').modify({ status: 'printed', lastAt: new Date().toISOString() })

export const queuedPrints = async () => (await db.printJobs.where('status').equals('queued').toArray()).sort((a, b) => a.at.localeCompare(b.at))
