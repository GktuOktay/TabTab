import { describe, expect, it } from 'vitest'
import { generateOpenApiDocument, ChatChannelX, ConvertMessageInput, SendMessageInputX } from '../src/index.js'

describe('WP-7 sohbet eklemleri sözleşmesi', () => {
  it('mesajdan kayıt ucu ve genişletilmiş şemalar OpenAPI belgesinde', () => {
    const doc = generateOpenApiDocument()
    expect(Object.keys(doc.paths ?? {})).toContain('/chat/messages/{id}:convert')
    const s = JSON.stringify(doc.components?.schemas ?? {})
    for (const n of ['ChatMessageX', 'ChatRef', 'ChatAttachment', 'ConvertMessageInput', 'ChatChannelX']) expect(s, n).toContain(n)
  })

  it('gönderme: metin ya da ek şart; en çok 5 ek; strict', () => {
    const id = '01HZ0000000000000000000000'
    expect(SendMessageInputX.safeParse({ text: 'a' }).success).toBe(true)
    expect(SendMessageInputX.safeParse({ text: '', attachmentIds: [id] }).success).toBe(true)
    expect(SendMessageInputX.safeParse({ attachmentIds: [id] }).success).toBe(true)
    expect(SendMessageInputX.safeParse({ text: '  ' }).success).toBe(false)
    expect(SendMessageInputX.safeParse({ text: 'a', attachmentIds: Array(6).fill(id) }).success).toBe(false)
    expect(SendMessageInputX.safeParse({ text: 'a', x: 1 }).success).toBe(false)
  })

  it('dönüştürme: tür başına zorunlu alanlar; genel kanal türü', () => {
    expect(ConvertMessageInput.safeParse({ to: 'expectation' }).success).toBe(true)
    expect(ConvertMessageInput.safeParse({ to: 'approval', type: 'deploy', impact: 'x', reversible: true }).success).toBe(true)
    expect(ConvertMessageInput.safeParse({ to: 'approval', type: 'deploy' }).success).toBe(false)
    expect(ConvertMessageInput.safeParse({ to: 'approval', type: 'imza', impact: 'x', reversible: true }).success).toBe(false)
    expect(ConvertMessageInput.safeParse({ to: 'nope' }).success).toBe(false)
    expect(ChatChannelX.shape.kind.safeParse('general').success).toBe(true)
  })
})
