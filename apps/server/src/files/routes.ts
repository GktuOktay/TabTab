import multipart from '@fastify/multipart'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { FILE_LIMITS, FileKind } from '@tabtab/api-contract'
import { authorize, type Visibility } from '@tabtab/domain'
import { validation } from '../core/errors.js'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { AppError, denyToError } from '../http/problem.js'
import { audited, param, principalOf, READ, writeCtx } from '../http/route-util.js'

// Dosya yükleme ve sunma (spec-0003 S-5, V-5). Gövde sınırı yükleme uçlarında yükseltilir; tür/boyut kararı serviste.

const UPLOAD_LIMIT = FILE_LIMITS.attachment + 64 * 1024

interface Upload {
  data: Buffer
  name: string
  fields: Record<string, string>
}

async function readUpload(request: FastifyRequest): Promise<Upload> {
  if (!request.isMultipart()) throw new AppError(415, 'unsupported_media_type', 'Unsupported media type', 'Send multipart/form-data.')
  const fields: Record<string, string> = {}
  let data: Buffer | null = null
  let name = 'dosya'
  for await (const part of request.parts()) {
    if (part.type === 'file') {
      if (part.fieldname !== 'file' || data !== null) throw validation({ path: part.fieldname, code: 'unexpected_field' })
      const buf = await part.toBuffer()
      if (part.file.truncated) throw validation({ path: 'file', code: 'file_too_large' })
      data = buf
      name = part.filename
    } else if (typeof part.value === 'string') fields[part.fieldname] = part.value
  }
  if (data === null) throw validation({ path: 'file', code: 'required' })
  return { data, name, fields }
}

export async function registerFileRoutes(app: FastifyInstance, deps: ApiDeps): Promise<void> {
  const files = asAsync(deps.services.files)
  await app.register(multipart, { throwFileSizeLimit: false, limits: { fileSize: FILE_LIMITS.attachment + 1, files: 1, fields: 8, fieldSize: 256, parts: 12 } })

  app.post('/files', { bodyLimit: UPLOAD_LIMIT, config: { action: 'uploadFile', recordType: 'file' } }, async (request, reply) => {
    const u = await readUpload(request)
    const kind = FileKind.safeParse(u.fields.kind ?? 'attachment')
    if (!kind.success) throw validation({ path: 'kind', code: 'invalid' })
    if (kind.data === 'logo') {
      const r = authorize(principalOf(request), 'setProjectLogo')
      if (!r.ok) throw denyToError(r)
    }
    const vis = u.fields.visibility
    if (vis !== undefined && vis !== 'internal' && vis !== 'customer') throw validation({ path: 'visibility', code: 'invalid' })
    const view = audited(reply, await files.upload(writeCtx(request), { data: u.data, name: u.name, kind: kind.data, project: u.fields.projectId, visibility: vis as Visibility | undefined }))
    return reply.code(201).send(view)
  })

  app.post('/projects/:id/logo', { bodyLimit: UPLOAD_LIMIT, config: { action: 'setProjectLogo', recordType: 'project' } }, async (request, reply) => {
    const u = await readUpload(request)
    return audited(reply, await files.setLogo(writeCtx(request), param(request), u.data, u.name))
  })

  app.get('/files/:sha([0-9a-f]{64})', { config: READ('file', 'sha') }, async (request, reply) => {
    const row = await files.find(principalOf(request), param(request, 'sha'))
    return reply
      .header('content-type', row.mime)
      .header('content-length', row.size)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .header('cross-origin-resource-policy', 'same-origin')
      .header('content-disposition', 'inline')
      .header('cache-control', 'private, max-age=31536000, immutable')
      .send(files.store.stream(row.sha256))
  })
}
