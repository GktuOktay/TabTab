import { randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { ExportRequest, ImportApplyRequest } from '@tabtab/api-contract'
import { validation } from '../core/errors.js'
import { projectArchivedError } from '../core/scope.js'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { AppError } from '../http/problem.js'
import { parse } from '../http/route-kit.js'
import { param, principalOf } from '../http/route-util.js'
import { TransferError } from './bundle.js'
import type { ActorCtx, Job } from './service.js'

// Taşıma uçları (spec-0008 §5). Hepsi yalnız CEO; müşteri görünümünde 404. Hatalar `TransferError` → problem+json.

const HIDDEN = { hiddenInCustomerView: true } as const

/** `TransferError` → HTTP: yok/süresi doldu 404; çakışma 409; paket içeriği/parola sorunları 422 (alan hatası olarak, değer yok). */
export function transferProblem(e: unknown): unknown {
  if (!(e instanceof TransferError)) return e
  if (e.code === 'not_found' || e.code === 'expired') return new AppError(404, 'not_found', 'Not found', e.message)
  // Arşivli yerel projeye birleştirme yazmadır (REQ-6): 409 `rule_violation`/`project_archived`.
  if (e.code === 'project_archived') return projectArchivedError()
  if (e.code === 'busy' || e.code === 'merge_confirmation_required' || e.code === 'code_taken' || e.code === 'id_collision') {
    return new AppError(409, 'rule_violation', 'Rule violation', e.message, { errors: [{ path: 'transfer', message: e.code }] })
  }
  return new AppError(422, 'validation_failed', 'Validation failed', e.message, { errors: [{ path: e.code === 'passphrase_required' || e.code === 'wrong_passphrase' ? 'passphrase' : 'file', message: e.code === 'too_large' ? 'bundle_too_large' : e.code }] })
}

const wrap = async <T>(f: () => Promise<T> | T): Promise<T> => {
  try {
    return await f()
  } catch (e) {
    throw transferProblem(e)
  }
}

function sse(request: FastifyRequest, reply: FastifyReply, get: () => Job, subscribe: (fn: (j: Job) => void) => () => void): void {
  reply.hijack()
  const raw = reply.raw
  raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no', 'x-request-id': request.id })
  let closed = false
  let unsub: (() => void) | null = null
  const close = (): void => {
    if (closed) return
    closed = true
    unsub?.()
    if (!raw.writableEnded) raw.end()
  }
  raw.on('close', close)
  const send = (j: Job): void => {
    if (closed) return
    const ev = j.state === 'running' ? 'progress' : j.state
    raw.write(`event: ${ev}\ndata: ${JSON.stringify(j)}\n\n`)
    if (j.state !== 'running') close()
  }
  const first = get()
  send(first)
  if (!closed) unsub = subscribe(send)
}

export function registerTransferRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { transfer } = deps.services
  const writes = asAsync(transfer)
  const actor = (request: FastifyRequest): ActorCtx => ({ principal: principalOf(request), via: 'rest', requestId: request.id })

  /* ---------- dışa aktarma ---------- */
  app.post('/exports', { config: { action: 'exportBundle', recordType: 'project', ...HIDDEN } }, async (request, reply) => {
    const body = parse(ExportRequest, request.body)
    const job = await wrap(() => writes.startExport({ projects: body.projects, passphrase: body.passphrase, unencrypted: body.unencrypted }, actor(request)))
    return reply.code(202).send(job)
  })
  app.get('/exports/:id', { config: { action: 'readTransfer', recordType: 'export', ...HIDDEN } }, async (request) => wrap(() => transfer.job(param(request))))
  app.get('/exports/:id/events', { config: { action: 'readTransfer', recordType: 'export', ...HIDDEN } }, async (request, reply) => {
    const id = param(request)
    await wrap(() => transfer.job(id))
    sse(request, reply, () => transfer.job(id), (fn) => transfer.subscribe(id, fn))
  })
  app.get('/exports/:id/download', { config: { action: 'readTransfer', recordType: 'export', ...HIDDEN } }, async (request, reply) => {
    const t = (request.query as Record<string, unknown>).t
    if (typeof t !== 'string') throw validation({ path: 't', code: 'required' })
    const d = await wrap(() => transfer.takeDownload(param(request), t))
    const stream = createReadStream(d.path)
    stream.on('close', d.done)
    return reply
      .header('content-type', 'application/octet-stream')
      .header('content-disposition', `attachment; filename="${d.fileName}"`)
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .send(stream)
  })

  /* ---------- içe aktarma ---------- */
  const max = deps.config.importMaxBytes
  app.post('/imports', { bodyLimit: max + 1024 * 1024, config: { action: 'analyzeImport', recordType: 'import', ...HIDDEN } }, async (request, reply) => {
    if (!request.isMultipart()) throw new AppError(415, 'unsupported_media_type', 'Unsupported media type', 'Send multipart/form-data.')
    await mkdir(deps.config.transferDir, { recursive: true, mode: 0o700 })
    const dest = `${deps.config.transferDir}/up-${randomBytes(8).toString('hex')}.upload`
    let passphrase: string | undefined
    let gotFile = false
    let s
    try {
      for await (const part of request.parts({ limits: { fileSize: max + 1, files: 1, fields: 4, fieldSize: 1024, parts: 6 } })) {
        if (part.type === 'file') {
          if (part.fieldname !== 'file' || gotFile) throw validation({ path: part.fieldname, code: 'unexpected_field' })
          gotFile = true
          let n = 0
          const cap = new Transform({
            transform(chunk: Buffer, _e, cb) {
              n += chunk.length
              if (n > max) return cb(validation({ path: 'file', code: 'file_too_large' }))
              cb(null, chunk)
            },
          })
          await pipeline(part.file, cap, createWriteStream(dest, { mode: 0o600 }))
          if (part.file.truncated) throw validation({ path: 'file', code: 'file_too_large' })
        } else if (part.fieldname === 'passphrase' && typeof part.value === 'string') passphrase = part.value
      }
      if (!gotFile) throw validation({ path: 'file', code: 'required' })
      s = await wrap(() => transfer.prepareImport(dest, passphrase))
    } catch (e) {
      await rm(dest, { force: true })
      throw e
    }
    // try dışında: yanıt hatası, hazırlanmış oturumun yüklemesini silmemeli (F-1).
    return reply.code(201).send({ id: s.id, expiresAt: new Date(s.expiresAt).toISOString(), analysis: s.analysis })
  })
  app.get('/imports/:id', { config: { action: 'readTransfer', recordType: 'import', ...HIDDEN } }, async (request) => {
    const s = await wrap(() => transfer.importSession(param(request)))
    return { id: s.id, expiresAt: new Date(s.expiresAt).toISOString(), analysis: s.analysis }
  })
  app.post('/imports/:id/apply', { config: { action: 'importBundle', recordType: 'import', ...HIDDEN } }, async (request, reply) => {
    const body = parse(ImportApplyRequest, request.body)
    const job = await wrap(() => writes.startApply(param(request), body.mappings, { dryRun: body.dryRun === true, confirmMerge: body.confirmMerge === true }, actor(request)))
    return reply.code(202).send(job)
  })
  app.get('/imports/:id/job', { config: { action: 'readTransfer', recordType: 'import', ...HIDDEN } }, async (request) => wrap(() => transfer.importJob(param(request))))
  app.get('/imports/:id/events', { config: { action: 'readTransfer', recordType: 'import', ...HIDDEN } }, async (request, reply) => {
    const jid = (await wrap(() => transfer.importJob(param(request)))).id
    sse(request, reply, () => transfer.job(jid), (fn) => transfer.subscribe(jid, fn))
  })
  app.delete('/imports/:id', { config: { action: 'analyzeImport', recordType: 'import', ...HIDDEN } }, async (request, reply) => {
    const id = param(request)
    await wrap(() => transfer.importSession(id))
    await transfer.dropImport(id)
    return reply.code(204).send()
  })
}
