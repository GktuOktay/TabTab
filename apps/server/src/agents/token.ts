import { randomBytes } from 'node:crypto'
import { b64url } from '../auth/crypto.js'

// Ajan token biçimi (spec-0001 §10.4): `tt_agent_<ULID>_<base64url(32 bayt)>`. ULID aynı zamanda `agent_token.id`'dir;
// DB'de yalnız sha256 ve gösterim öneki (ilk 12 karakter) saklanır.

export const TOKEN_PREFIX = 'tt_agent_'
export const TOKEN_RE = /^tt_agent_([0-9A-HJKMNP-TV-Z]{26})_([A-Za-z0-9_-]{43})$/

export function generateToken(tokenId: string): string {
  return `${TOKEN_PREFIX}${tokenId}_${b64url(randomBytes(32))}`
}

export const displayPrefix = (token: string): string => token.slice(0, 12)

/** `Authorization` başlığından Bearer değeri. Başlık yoksa undefined; biçim bozuksa null. */
export function parseBearer(header: string | undefined): string | null | undefined {
  if (header === undefined) return undefined
  const m = /^Bearer ([^\s]+)$/i.exec(header.trim())
  return m ? m[1]! : null
}
