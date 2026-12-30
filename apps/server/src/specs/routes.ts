import type { FastifyInstance } from 'fastify'
import { AddGateInput, CloseFindingInput, GateName, GateResultInput, ListSpecsQuery, RejectSpecInput, RequestChangeInput, ReviseSpecInput, SetLaneInput, SetSignatureSourceInput, SignSpecInput } from '@tabtab/api-contract'
import { authorize, type GateName as Gate } from '@tabtab/domain'
import { ifMatchOf, setEtag } from '../core/etag.js'
import { assertCursorShape } from '../core/paging.js'
import type { ApiDeps } from '../http/api.js'
import { denyToError } from '../http/problem.js'
import { parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, query, READ, writeCtx } from '../http/route-util.js'

// Spec, kapı, imza (spec-0001 §8.2 "Spec, kapı, imza"; T-19, T-20). Kapı uçları ajan kapsamını (`gate:<ad>`) handler'da
// `authorize` ile denetler (kapı adı yoldadır); denetim `config.action` ile error handler'da yazılır.

const PROJ = '[A-Za-z0-9]{2,26}'
const GATES = 'spec-critic|appsec|architecture-board'

export function registerSpecRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const specs = deps.services.specs

  /* ----- imza kaynağı (spec-0046) ----- */
  const source = deps.services.signatureSource
  app.get(`/projects/:id(${PROJ})/signature-source`, { config: { action: 'readSignatureSource', recordType: 'project', hiddenInCustomerView: true } }, async (request) => await source.get(principalOf(request), param(request)))
  app.put(`/projects/:id(${PROJ})/signature-source`, { config: { action: 'setSignatureSource', recordType: 'project', hiddenInCustomerView: true } }, async (request, reply) => audited(reply, await source.set(writeCtx(request), param(request), parse(SetSignatureSourceInput, request.body))))

  app.get('/specs', { config: READ('spec') }, async (request) => {
    assertCursorShape(query(request).cursor)
    const v = parse(ListSpecsQuery, request.query)
    return await specs.list(principalOf(request), { project: v.project, status: v['f.status'], lane: v['f.lane']?.map(Number), q: v['f.q'], from: v.from, to: v.to, openFindings: v['f.openFindings'], signatureSource: v.signatureSource, sort: v.sort, cursor: v.cursor, limit: v.limit })
  })

  app.get(`/specs/:id(${KEY})`, { config: READ('spec') }, async (request, reply) => {
    const { row, body } = await specs.get(principalOf(request), param(request))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.get(`/specs/:id(${KEY})/versions`, { config: READ('spec') }, async (request) => await specs.versions(principalOf(request), param(request)))

  app.get(`/specs/:id(${KEY})/versions/:n(\\d{1,6})`, { config: READ('spec') }, async (request) => await specs.version(principalOf(request), param(request), Number(param(request, 'n'))))

  app.get(`/specs/:id(${KEY})/diff`, { config: READ('spec') }, async (request) => {
    const q = query(request)
    const num = (v: unknown): number | undefined => (typeof v === 'string' && /^\d{1,6}$/.test(v) ? Number(v) : undefined)
    return await specs.diff(principalOf(request), param(request), { from: num(q.from), to: num(q.to) })
  })

  app.get(`/specs/:id(${KEY})/signatures`, { config: { action: 'readSignatures', recordType: 'spec', hiddenInCustomerView: true } }, async (request) => await specs.signatures(principalOf(request), param(request)))

  /* ----- sürüm (K-6) ----- */
  app.post(`/specs/:id(${KEY})/versions`, { config: { action: 'reviseSpec', recordType: 'spec', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await specs.revise(writeCtx(request), param(request), parse(ReviseSpecInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  /* ----- kapı sonucu (K-7, K-8, K-12) ----- */
  app.put(`/specs/:id(${KEY})/versions/:n(\\d{1,6})/gates/:gate(${GATES})`, { config: { auth: 'any', action: 'passGate', recordType: 'spec', idem: 'optional' } }, async (request, reply) => {
    const p = principalOf(request)
    const gate = GateName.parse(param(request, 'gate'))
    const r = authorize(p, 'passGate', { gate })
    if (!r.ok) throw denyToError(r)
    const { row, view } = audited(reply, await specs.passGate(writeCtx(request), param(request), Number(param(request, 'n')), gate, parse(GateResultInput, request.body)))
    setEtag(reply, row.id, row.version)
    return { spec: view }
  })

  app.post(`/specs/:id(${KEY})/findings/:fid(${KEY})::close`, { config: { auth: 'any', action: 'closeFinding', recordType: 'spec', idem: 'optional' } }, async (request, reply) => {
    const p = principalOf(request)
    const input = parse(CloseFindingInput, request.body)
    const check = (gate: Gate): void => {
      const r = authorize(p, 'closeFinding', { gate })
      if (!r.ok) throw denyToError(r)
    }
    // CEO her bulguyu kapatabilir; ajan yalnız bulguyu açan kapının kapsamıyla (servis bulguyu bulunca denetler).
    if (p.kind !== 'agent') check('spec-critic')
    const { row, view } = audited(reply, await specs.closeFinding(writeCtx(request), param(request), param(request, 'fid'), input, (gate) => check(gate)))
    setEtag(reply, row.id, row.version)
    return view
  })

  /* ----- durum geçişleri (§20.1) ----- */
  app.post(`/specs/:id(${KEY})::submit`, { config: { action: 'submitSpec', recordType: 'spec', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, view } = audited(reply, await specs.submit(writeCtx(request), param(request), match))
    setEtag(reply, row.id, row.version)
    return view
  })

  app.post(`/specs/:id(${KEY})::request-change`, { config: { action: 'requestSpecChange', recordType: 'spec', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, view } = audited(reply, await specs.requestChange(writeCtx(request), param(request), parse(RequestChangeInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return view
  })

  app.post(`/specs/:id(${KEY})::reject`, { config: { action: 'rejectSpec', recordType: 'spec', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, view } = audited(reply, await specs.reject(writeCtx(request), param(request), parse(RejectSpecInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return view
  })

  app.patch(`/specs/:id(${KEY})/lane`, { config: { action: 'setLane', recordType: 'spec', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, view } = audited(reply, await specs.setLane(writeCtx(request), param(request), parse(SetLaneInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return view
  })

  app.post(`/specs/:id(${KEY})/gates`, { config: { action: 'addGate', recordType: 'spec', idem: 'optional' } }, async (request, reply) => {
    const { row, view } = audited(reply, await specs.addGate(writeCtx(request), param(request), parse(AddGateInput, request.body).gate))
    setEtag(reply, row.id, row.version)
    return view
  })

  /* ----- imza (K-4, K-5) ----- */
  app.post(`/specs/:id(${KEY})/sign`, { config: { action: 'signSpec', recordType: 'spec', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, signature, unblocked } = audited(reply, await specs.sign(writeCtx(request), param(request), match, parse(SignSpecInput, request.body)))
    setEtag(reply, row.id, row.version)
    return { signature, unblocked }
  })
}
