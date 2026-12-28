import type { FastifyInstance } from 'fastify'
import { AgentWorkSettingsPatch, ForceReleaseRequest } from '@tabtab/api-contract'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { ceoOf, parse } from '../http/route-kit.js'

// Ajan masası ve iş kilitleri (WP-4). Hepsi CEO-only ve müşteri görünümünde 404; ajanlar işi MCP ile alır.
const hidden = { hiddenInCustomerView: true } as const
const ULID_RE = '^[0-9A-HJKMNP-TV-Z]{26}'

export function registerAgentWorkRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const agentWork = asAsync(deps.services.agentWork)

  app.get('/agent-work/desk', { config: { action: 'readAgentDesk', recordType: 'agent', ...hidden } }, async (request) => {
    ceoOf(request)
    return await agentWork.desk()
  })

  app.get('/agent-work/claims', { config: { action: 'readAgentDesk', recordType: 'issue_claim', ...hidden } }, async (request) => {
    ceoOf(request)
    return await agentWork.activeClaims()
  })

  app.post(`/agent-work/claims/:id(${ULID_RE})::release`, { config: { action: 'forceReleaseClaim', recordType: 'issue_claim', ...hidden } }, async (request, reply) => {
    const p = ceoOf(request)
    const { reason } = parse(ForceReleaseRequest, request.body)
    await agentWork.forceRelease({ principal: p, requestId: request.id }, (request.params as { id: string }).id, reason)
    return reply.code(204).send()
  })

  app.get('/agent-work/settings', { config: { action: 'readAgentDesk', recordType: 'agent_work_setting', ...hidden } }, async (request) => {
    ceoOf(request)
    return await agentWork.settings()
  })

  app.patch('/agent-work/settings', { config: { action: 'setAgentWorkSettings', recordType: 'agent_work_setting', ...hidden } }, async (request) => {
    const p = ceoOf(request)
    const patch = parse(AgentWorkSettingsPatch, request.body)
    return (await agentWork.updateSettings({ principal: p, requestId: request.id }, patch)).value
  })
}
