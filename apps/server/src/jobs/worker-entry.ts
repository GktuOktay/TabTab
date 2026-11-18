import { parentPort, workerData } from 'node:worker_threads'
import { runHandler, type WorkerRequest } from './handlers.js'

// worker_threads giriş noktası: tek istek, tek yanıt. Hata mesajı iletilir (yığın ve gizli veri değil).
try {
  const result = runHandler(workerData as WorkerRequest)
  parentPort?.postMessage({ ok: true, result })
} catch (e) {
  parentPort?.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) })
}
