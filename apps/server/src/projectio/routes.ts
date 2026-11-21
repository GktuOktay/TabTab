import type { FastifyInstance } from 'fastify'
import { validation } from '../core/errors.js'
import type { ApiDeps } from '../http/api.js'
import { audited, param, writeCtx } from '../http/route-util.js'

// Proje taşıma uçları (yalnız süper admin: ajan token'ı yetki matrisinde 403; müşteri görünümünde 404).

/** Sıkıştırılmış arşiv üst sınırı (açılmış toplam `LIMITS.totalBytes` ayrıca denetlenir). */
const UPLOAD_LIMIT = 256 * 1024 * 1024

export function registerProjectIoRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { projectIo } = deps.services
  // @fastify/multipart dosya yolları tarafından aynı kapsamda zaten kayıtlıdır; burada yalnız çağrı başına sınır yükseltilir.

  app.get('/projects/:id/export', { config: { action: 'exportProject', recordType: 'project', hiddenInCustomerView: true } }, async (request, reply) => {
    const out = audited(reply, projectIo.export(writeCtx(request), param(request)))
    return reply
      .header('content-type', 'application/gzip')
      .header('content-length', out.data.length)
      .header('content-disposition', `attachment; filename="${out.filename}"`)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'no-store')
      .send(out.data)
  })

  app.post('/projects::import', { bodyLimit: UPLOAD_LIMIT + 64 * 1024, config: { action: 'importProject', recordType: 'project', hiddenInCustomerView: true } }, async (request, reply) => {
    if (!request.isMultipart()) throw validation({ path: 'file', code: 'required' })
    let data: Buffer | null = null
    const fields: Record<string, string> = {}
    for await (const part of request.parts({ limits: { fileSize: UPLOAD_LIMIT, files: 1, fields: 4, fieldSize: 64, parts: 6 } })) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file' || data !== null) throw validation({ path: part.fieldname, code: 'unexpected_field' })
        const buf = await part.toBuffer()
        if (part.file.truncated) throw validation({ path: 'file', code: 'file_too_large' })
        data = buf
      } else if (typeof part.value === 'string') fields[part.fieldname] = part.value
    }
    if (data === null) throw validation({ path: 'file', code: 'required' })
    if (fields.code !== undefined && !/^[A-Z]{2,5}$/.test(fields.code)) throw validation({ path: 'code', code: 'invalid' })
    const out = audited(reply, await projectIo.import(writeCtx(request), data, { code: fields.code }))
    return reply.code(201).send(out)
  })
}
