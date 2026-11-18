import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify'
import type { Deny } from '@tabtab/domain'

// RFC 9457 problem+json hata modeli (spec-0001 §8.1, §20.6).
// Kod tablosu T-5'te `packages/api-contract/src/errors.ts` içine taşınır; o zamana dek burada.

export const PROBLEM_CODES = [
  'bad_request',
  'unauthenticated',
  'not_found',
  'unsupported_media_type',
  'validation_failed',
  'rate_limited',
  'not_ready',
  'maintenance',
  'internal_error',
] as const
export type ProblemCode = (typeof PROBLEM_CODES)[number]

export interface ProblemDetail {
  type: string
  title: string
  status: number
  code: string
  detail: string
  errors?: Array<{ path: string; message: string }>
  [extension: string]: unknown
}

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly title: string,
    readonly detail: string = title,
    readonly extra: { errors?: ProblemDetail['errors']; [k: string]: unknown } = {},
    /** Yanıt başlıkları (`Retry-After`, `WWW-Authenticate`). */
    readonly headers: Record<string, string> = {},
  ) {
    super(detail)
    this.name = 'AppError'
  }
}

export function problemBody(status: number, code: string, title: string, detail: string, extra: object = {}): ProblemDetail {
  return { type: `urn:tabtab:problem:${code}`, title, status, code, detail, ...extra }
}

export function sendProblem(reply: FastifyReply, body: ProblemDetail): FastifyReply {
  return reply
    .code(body.status)
    .header('content-type', 'application/problem+json; charset=utf-8')
    .header('cache-control', 'no-store')
    .send(body)
}

/** Gövdesi ve iç ayrıntısı sızmayan, sabit metinli eşleme. İstemci hatalarında Fastify mesajı dönmez. */
export function toProblem(err: unknown): ProblemDetail {
  if (err instanceof AppError) {
    return problemBody(err.status, err.code, err.title, err.detail, err.extra)
  }
  const e = err as FastifyError
  if (Array.isArray(e?.validation)) {
    const errors = e.validation.map((v) => ({
      path: String(v.instancePath ?? '').replace(/^\//, '').replaceAll('/', '.'),
      message: String(v.message ?? 'invalid'),
    }))
    return problemBody(422, 'validation_failed', 'Validation failed', 'Request validation failed.', { errors })
  }
  if (e?.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
    return problemBody(415, 'unsupported_media_type', 'Unsupported media type', 'Content-Type must be application/json.')
  }
  const status = typeof e?.statusCode === 'number' ? e.statusCode : 500
  if (status >= 400 && status < 500) {
    return problemBody(400, 'bad_request', 'Bad request', 'The request is malformed.')
  }
  return problemBody(500, 'internal_error', 'Internal error', 'The server could not process the request.')
}

/** Domain reddini (`Deny`) HTTP hatasına çevirir; `rule_violation` alt kodu `subcode` olarak gider (§20.6). */
export function denyToError(d: Deny, headers: Record<string, string> = {}): AppError {
  // `forbidden` yalnız bilinmeyen eylem içindir; sözleşme kodu `agent_not_allowed`.
  const code = d.code === 'forbidden' ? 'agent_not_allowed' : d.code
  const extra: Record<string, unknown> = {}
  if (d.sub) extra.subcode = d.sub
  if (d.fields?.length) extra.errors = d.fields.map((f) => ({ path: f.path, message: f.code }))
  return new AppError(d.status, code, d.reason, d.reason, extra, headers)
}

export function errorHandler(err: unknown, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  const body = toProblem(err)
  if (err instanceof AppError) for (const [k, v] of Object.entries(err.headers)) reply.header(k, v)
  if (body.status >= 500) request.log.error({ err }, 'unhandled error')
  return sendProblem(reply, body)
}

export function notFoundBody(): ProblemDetail {
  return problemBody(404, 'not_found', 'Not found', 'The resource does not exist.')
}
