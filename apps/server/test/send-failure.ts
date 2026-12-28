import { ServerResponse } from 'node:http'
import { vi } from 'vitest'

/** İlk 201 yanıtının `end` çağrısını patlatır (yanıt gönderim hatası). Sonrasında `vi.restoreAllMocks()`. */
export function failFirst201(): () => boolean {
  const end = ServerResponse.prototype.end as (this: ServerResponse, ...a: unknown[]) => ServerResponse
  let failed = false
  vi.spyOn(ServerResponse.prototype, 'end').mockImplementation(function (this: ServerResponse, ...a: unknown[]) {
    if (!failed && this.statusCode === 201) {
      failed = true
      throw new Error('send failed')
    }
    return end.apply(this, a)
  })
  return () => failed
}
