import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Principal } from '@tabtab/domain'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError } from './problem.js'

// T-18..T-21 rota yardımcıları (work/routes.ts'dekilerin ortak kopyası).

export function principalOf(request: FastifyRequest): Principal {
  if (!request.principal) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'Authentication required.')
  return request.principal
}

export const writeCtx = (request: FastifyRequest): WriteCtx => ({ principal: principalOf(request), requestId: request.id })

/** `X-Audit-Id` yalnız bir denetim satırı yazıldıysa. */
export function audited<T>(reply: FastifyReply, w: Written<T>): T {
  if (w.auditId) reply.header('x-audit-id', w.auditId)
  return w.value
}

export const query = (request: FastifyRequest): Record<string, unknown> => (request.query ?? {}) as Record<string, unknown>
export const param = (request: FastifyRequest, name = 'id'): string => (request.params as Record<string, string>)[name]!

export const READ = (recordType: string, idParam = 'id') => ({ action: 'readRecords', recordType, idParam }) as const
export const KEY = '[A-Za-z0-9-]{1,40}'
