import type { FastifyInstance } from 'fastify'
import { BaselineInput, RunnerInboxQuery, RunnerMetricsQuery, RunnerRunInput, RunnerSettingsPatch, RunnerStartInput } from '@tabtab/api-contract'
import type { ApiDeps } from '../http/api.js'
import { AppError } from '../http/problem.js'
import { ceoOf, parse } from '../http/route-kit.js'

// TabTab Runner (spec-0007). `/agent/*`: yalnız ajan token'ı (CEO oturumu 403). `/runner/*`: CEO-only, müşteri görünümünde 404.
const hidden = { hiddenInCustomerView: true } as const

export function registerRunnerRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { runner } = deps.services
  const agentOnly = (request: { principal: unknown }): void => {
    if ((request.principal as { kind?: string } | null)?.kind !== 'agent') throw new AppError(403, 'forbidden', 'Forbidden', 'This endpoint is for agent tokens.')
  }

  app.get('/agent/inbox', { config: { action: 'readAgentInbox', recordType: 'runner_inbox' } }, async (request) => {
    agentOnly(request)
    const q = parse(RunnerInboxQuery, request.query)
    const ac = new AbortController()
    request.raw.on('close', () => ac.abort())
    return runner.inbox(request.principal!, { cursor: q.cursor, waitSec: q.wait ?? 0, signal: ac.signal })
  })

  app.post('/agent/runner-runs', { config: { action: 'recordRunnerRun', recordType: 'runner_run' } }, async (request, reply) => {
    agentOnly(request)
    const input = parse(RunnerRunInput, request.body)
    return reply.code(201).send(runner.recordRun(request.principal!, input))
  })

  app.post('/agent/runner-runs/start', { config: { action: 'recordRunnerStart', recordType: 'runner_run' } }, async (request, reply) => {
    agentOnly(request)
    runner.runStarted(request.principal!, parse(RunnerStartInput, request.body))
    return reply.code(204).send()
  })

  app.get('/runner/settings', { config: { action: 'readRunner', recordType: 'runner_setting', ...hidden } }, async (request) => {
    ceoOf(request)
    return runner.settings()
  })

  app.patch('/runner/settings', { config: { action: 'setRunnerSettings', recordType: 'runner_setting', ...hidden } }, async (request) => {
    const p = ceoOf(request)
    return runner.updateSettings({ principal: p, requestId: request.id }, parse(RunnerSettingsPatch, request.body)).value
  })

  app.get('/runner/metrics', { config: { action: 'readRunner', recordType: 'runner_run', ...hidden } }, async (request) => {
    ceoOf(request)
    return runner.metrics(parse(RunnerMetricsQuery, request.query).days ?? 7)
  })

  app.post('/runner/baseline', { config: { action: 'addRunnerBaseline', recordType: 'runner_baseline', ...hidden } }, async (request, reply) => {
    const p = ceoOf(request)
    return reply.code(201).send(runner.addBaseline({ principal: p, requestId: request.id }, parse(BaselineInput, request.body)).value)
  })
}
