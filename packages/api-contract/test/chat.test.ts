import { describe, expect, it } from 'vitest'
import { generateOpenApiDocument, ChatMessage, CreateScheduleInput, SchedulePatch, SendMessageInput, EVENT_DATA, EVENT_TYPES } from '../src/index.js'

describe('spec-0002 sözleşmesi', () => {
  const doc = generateOpenApiDocument()
  const paths = Object.keys(doc.paths ?? {})

  it('sohbet, olay ve zamanlama uçları OpenAPI belgesinde', () => {
    for (const p of ['/chat/channels', '/chat/channels/{id}/messages', '/chat/channels/{id}:read', '/chat/unread', '/events', '/schedules', '/schedules/{id}']) expect(paths, p).toContain(p)
    expect((doc.paths!['/chat/channels/{id}/messages'] as { post: { responses: Record<string, unknown> } }).post.responses).toHaveProperty('201')
    expect((doc.paths!['/events'] as { get: { responses: Record<string, unknown> } }).get.responses).toHaveProperty('403')
  })

  it('şemalar strict; mesaj ve program doğrulaması', () => {
    expect(SendMessageInput.safeParse({ text: 'merhaba' }).success).toBe(true)
    expect(SendMessageInput.safeParse({ text: '' }).success).toBe(false)
    expect(SendMessageInput.safeParse({ text: 'a', x: 1 }).success).toBe(false)
    expect(CreateScheduleInput.safeParse({ agentId: 'a', projectId: 'p', title: 'T', cron: '*/5 * * * *', kind: 'issue' }).success).toBe(true)
    expect(CreateScheduleInput.safeParse({ agentId: 'a', projectId: 'p', title: 'T', cron: '*/5 * * * *', kind: 'other' }).success).toBe(false)
    expect(SchedulePatch.safeParse({ enabled: false }).success).toBe(true)
    expect(ChatMessage.safeParse({ id: 'x' }).success).toBe(false)
  })

  it('olay türleri ve yük şemaları tutarlı', () => {
    for (const t of EVENT_TYPES) expect(EVENT_DATA, t).toHaveProperty([t])
    expect(EVENT_DATA['record.changed'].safeParse({ type: 'issue', id: 'x' }).success).toBe(true)
    expect(EVENT_DATA.counter.safeParse({ extra: 1 }).success).toBe(false)
  })
})
