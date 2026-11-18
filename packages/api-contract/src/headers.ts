import { z } from './common.js'

/** `ETag: W/"<id>:<rowVersion>"` (§8.1). */
export const ETAG_PATTERN = /^W\/"[0-9A-HJKMNP-TV-Z]{26}:\d+"$/
export const ETag = z.string().regex(ETAG_PATTERN).openapi({ example: 'W/"01J9Z3K8M6Q4W2T7V5X1B0C8DE:3"' })
export const IfMatchHeader = z.strictObject({ 'if-match': ETag })
export const IdempotencyKey = z.string().min(8).max(128).regex(/^[\x21-\x7e]+$/)
export const IdempotencyHeader = z.object({ 'idempotency-key': IdempotencyKey.optional() })
export const IdempotencyRequiredHeader = z.object({ 'idempotency-key': IdempotencyKey })

export function formatEtag(id: string, rowVersion: number): string {
  return `W/"${id}:${rowVersion}"`
}

export function parseEtag(value: string): { id: string; rowVersion: number } | null {
  if (!ETAG_PATTERN.test(value)) return null
  const body = value.slice(3, -1)
  const [id, v] = body.split(':') as [string, string]
  return { id, rowVersion: Number(v) }
}
