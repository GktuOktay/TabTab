import { describe, expect, it } from 'vitest'
import { REF_PATH } from './HttpChatParts'

describe('sohbet kayıt bağlantıları', () => {
  it('beklenen için var olan rota kullanılır (Pano kuyruğu süzgeci); /beklenenler diye rota yoktur', () => {
    expect(REF_PATH.expectation('x')).toBe('/?k=beklenen')
    for (const t of Object.keys(REF_PATH) as Array<keyof typeof REF_PATH>) expect(REF_PATH[t]('id1')).not.toContain('/beklenenler')
  })
})
