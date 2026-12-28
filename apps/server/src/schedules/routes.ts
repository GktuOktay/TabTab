import type { FastifyInstance } from 'fastify'
import { CreateScheduleInput, SchedulePatch } from '@tabtab/api-contract'
import { ifMatchOf, setEtag } from '../core/etag.js'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, param, principalOf, writeCtx } from '../http/route-util.js'

// Zamanlanmış ajan işleri (spec-0002 K-47): yalnız CEO yazar; ajan yalnız kendi programlarını okur.
const ID = '[0-9A-HJKMNP-TV-Z]{26}'

export function registerScheduleRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const schedules = asAsync(deps.services.schedules)

  app.get('/schedules', { config: { action: 'readRecords', recordType: 'schedule' } }, async (request) => ({ items: await schedules.list(principalOf(request)) }))

  app.post('/schedules', { config: { action: 'createSchedule', recordType: 'schedule', idem: 'optional' } }, async (request, reply) => {
    const { row, body } = audited(reply, await schedules.create(writeCtx(request), parse(CreateScheduleInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  app.patch(`/schedules/:id(${ID})`, { config: { action: 'updateSchedule', recordType: 'schedule' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await schedules.update(writeCtx(request), param(request), parse(SchedulePatch, request.body), match))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.delete(`/schedules/:id(${ID})`, { config: { action: 'deleteSchedule', recordType: 'schedule' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    audited(reply, await schedules.remove(writeCtx(request), param(request), match))
    return reply.code(204).send()
  })
}
