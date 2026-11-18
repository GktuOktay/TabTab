import { AgentDesk, AgentWorkSettings, IssueClaimList } from '@tabtab/api-contract'
import type { HttpClient } from './http-client'
import { succeed, type AgentWorkRepo } from './types'

// WP-4 HttpRepo modülü: ajan masası, etkin kilitler, zorla bırakma, ayarlar, ajan duraklat/devam. Yanıtlar sözleşme şemasıyla doğrulanır.

const enc = encodeURIComponent

export function makeAgentWork(c: HttpClient): AgentWorkRepo {
  return {
    async desk() {
      const r = await c.request('GET', '/agent-work/desk', { schema: AgentDesk })
      return r.ok ? succeed(r.data) : r
    },
    async claims() {
      const r = await c.request('GET', '/agent-work/claims', { schema: IssueClaimList })
      return r.ok ? succeed(r.data) : r
    },
    forceRelease: (claimId, reason) => c.request('POST', `/agent-work/claims/${enc(claimId)}:release`, { body: { reason } }),
    async settings() {
      const r = await c.request('GET', '/agent-work/settings', { schema: AgentWorkSettings })
      return r.ok ? succeed(r.data) : r
    },
    async updateSettings(patch) {
      const r = await c.request('PATCH', '/agent-work/settings', { body: patch, schema: AgentWorkSettings })
      return r.ok ? succeed(r.data) : r
    },
    async setPaused(agentId, paused) {
      const r = await c.request('POST', `/agents/${enc(agentId)}:${paused ? 'pause' : 'resume'}`)
      return r.ok ? succeed(null) : r
    },
  }
}
