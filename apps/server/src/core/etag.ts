import type { FastifyReply, FastifyRequest } from 'fastify'
import { formatEtag, parseEtag } from '@tabtab/api-contract'
import { AppError } from '../http/problem.js'

// ETag / If-Match (§8.1, C-15, C-16): `ETag: W/"<id>:<rowVersion>"`, `rowVersion` = satır `version` sütunu.
// Eksik başlık `428 precondition_required`, biçim dışı `400 bad_request`, uyuşmazlık `412 precondition_failed`.

export interface IfMatch {
  id: string
  rowVersion: number
}

export function ifMatchOf(request: FastifyRequest): IfMatch {
  const h = request.headers['if-match']
  if (h === undefined) throw new AppError(428, 'precondition_required', 'Precondition required', 'The If-Match header is required.')
  const v = typeof h === 'string' ? parseEtag(h.trim()) : null
  if (!v) throw new AppError(400, 'bad_request', 'Bad request', 'The If-Match header is malformed.')
  return v
}

/** İşlem içinde, kayıt okunduktan sonra çağrılır. */
export function assertMatch(match: IfMatch, rec: { id: string; version: number }): void {
  if (match.id !== rec.id || match.rowVersion !== rec.version) throw new AppError(412, 'precondition_failed', 'Precondition failed', 'The record changed; reload and retry.')
}

export const setEtag = (reply: FastifyReply, id: string, version: number): FastifyReply => reply.header('etag', formatEtag(id, version))
