import { Worker } from 'node:worker_threads'
import { assertOutsideTx } from '../db/async.js'
import { runHandler, type JobName, type WorkerRequest } from './handlers.js'

/** Derlenmiş giriş yolu. Kaynaktan (vitest, .ts) çalışırken `dist` çıktısı kullanılır (testler önce `tsc -b` çalıştırır). */
export function workerEntryUrl(): URL {
  return import.meta.url.endsWith('.ts') ? new URL('../../dist/jobs/worker-entry.js', import.meta.url) : new URL('./worker-entry.js', import.meta.url)
}

export type JobExecutor = <T>(job: JobName, dbPath: string, args?: Record<string, unknown>) => Promise<T>

/** Ağır işi `worker_threads` içinde çalıştırır; sonuç ya da hata Promise ile döner, olay döngüsü serbest kalır. */
export function runInWorker<T>(job: JobName, dbPath: string, args: Record<string, unknown> = {}, timeoutMs = 15 * 60 * 1000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    assertOutsideTx('worker')
    const req: WorkerRequest = { job, dbPath, args }
    const w = new Worker(workerEntryUrl(), { workerData: req })
    const timer = setTimeout(() => {
      w.terminate().catch((e: unknown) => console.error(e))
      reject(new Error(`job ${job} timed out`))
    }, timeoutMs)
    let settled = false
    const done = (fn: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
    }
    w.once('message', (m: { ok: boolean; result?: T; error?: string }) => done(() => (m.ok ? resolve(m.result as T) : reject(new Error(m.error ?? 'job failed')))))
    w.once('error', (e) => done(() => reject(e)))
    w.once('exit', (code) => done(() => reject(new Error(`worker exited with code ${code}`))))
  })
}

/** Aynı süreçte (worker'sız) çalıştıran yürütücü: yalnız test ve CLI için. */
export const runInline: JobExecutor = async <T>(job: JobName, dbPath: string, args: Record<string, unknown> = {}) => runHandler({ job, dbPath, args }) as T

export const workerExecutor: JobExecutor = <T>(job: JobName, dbPath: string, args?: Record<string, unknown>) => runInWorker<T>(job, dbPath, args)
