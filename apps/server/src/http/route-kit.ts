import type { FastifyRequest } from 'fastify'
import type { Principal } from '@tabtab/domain'
import type { z } from 'zod'
import type { RequestCtx } from '../auth/identity.js'
import { AppError } from './problem.js'

// Rota yardımcıları: şema ile gövde doğrulama (RFC 9457 alan hataları, değer içermez) ve principal çıkarımı.

/** `.strict()` şema ile doğrular; hata `422 validation_failed` (yol + ileti, değer yok). */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data ?? {})
  if (r.success) return r.data
  throw new AppError(422, 'validation_failed', 'Validation failed', 'Request validation failed.', {
    errors: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  })
}

export type CeoPrincipal = Extract<Principal, { kind: 'ceo' }>

export function ceoOf(request: FastifyRequest): CeoPrincipal {
  const p = request.principal
  if (p?.kind !== 'ceo') throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'A signed-in session is required.')
  return p
}

export const ctxOf = (request: FastifyRequest): RequestCtx => ({ requestId: request.id, ip: request.ip, userAgent: request.headers['user-agent'] })

export const isUnsafe = (method: string): boolean => !['GET', 'HEAD', 'OPTIONS'].includes(method)
