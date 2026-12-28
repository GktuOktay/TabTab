import type { FastifyInstance } from 'fastify'
import { CompleteExpectationInput, CountersQuery, CreateExpectationInput, NotifyPrefs, ListAuditQuery, ListExpectationsQuery, ListNotificationsQuery, ListSavedViewsQuery, MarkReadInput, SavedViewInput, SetVisibilityInput, UiPrefInput, UiPrefKey } from '@tabtab/api-contract'
import { normalizePrefs } from '@tabtab/domain'
import { ifMatchOf, setEtag } from '../core/etag.js'
import { assertCursorShape } from '../core/paging.js'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { AppError } from '../http/problem.js'
import { parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, query, READ, writeCtx } from '../http/route-util.js'
import { VISIBILITY_TABLES, type NodeType, type VisibilityType } from './repo.js'

// Beklenenler, bildirim, sayaç, denetim, zincir, görünürlük, salt okunur kayıtlar (spec-0001 §8.2; T-21).

const NODE_TYPES: Record<string, NodeType> = { question: 'question', questions: 'question', decision: 'decision', decisions: 'decision', spec: 'spec', specs: 'spec', issue: 'issue', issues: 'issue' }

export function registerMiscRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const misc = asAsync(deps.services.misc)

  /* ----- beklenenler ----- */
  app.get('/expectations', { config: READ('expectation') }, async (request) => {
    assertCursorShape(query(request).cursor)
    const v = parse(ListExpectationsQuery, request.query)
    return await misc.listExpectations(principalOf(request), { project: v.project, status: v['f.status'], q: v['f.q'], from: v.from, to: v.to, sort: v.sort, cursor: v.cursor, limit: v.limit })
  })

  app.get(`/expectations/:id(${KEY})`, { config: READ('expectation') }, async (request, reply) => {
    const { row, body } = await misc.getExpectation(principalOf(request), param(request))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post('/expectations', { config: { action: 'createExpectation', recordType: 'expectation', idem: 'create' } }, async (request, reply) => {
    const { row, body } = audited(reply, await misc.createExpectation(writeCtx(request), parse(CreateExpectationInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  app.post(`/expectations/:id(${KEY})::complete`, { config: { action: 'completeExpectation', recordType: 'expectation', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await misc.completeExpectation(writeCtx(request), param(request), parse(CompleteExpectationInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return body
  })

  /* ----- bildirim, sayaç ----- */
  app.get('/notifications', { config: READ('notification') }, async (request) => {
    assertCursorShape(query(request).cursor)
    return await misc.listNotifications(principalOf(request), parse(ListNotificationsQuery, request.query))
  })

  app.post('/notifications::mark-read', { config: { action: 'markNotificationsRead', recordType: 'notification' } }, async (request) => await misc.markRead(principalOf(request), parse(MarkReadInput, request.body)))

  app.get('/notification-prefs', { config: { action: 'readNotifyPrefs', recordType: 'notification' } }, async (_request, reply) => {
    reply.header('cache-control', 'no-store')
    return await misc.getNotifyPrefs()
  })

  app.put('/notification-prefs', { config: { action: 'updateNotifyPrefs', recordType: 'notification' } }, async (request, reply) => audited(reply, await misc.setNotifyPrefs(writeCtx(request), normalizePrefs(parse(NotifyPrefs, request.body)))))

  app.get('/notification-external', { config: { action: 'readExternalNotify', recordType: 'notification' } }, async (_request, reply) => {
    reply.header('cache-control', 'no-store')
    return await misc.externalStatus()
  })

  app.post('/notification-external/test', { config: { action: 'testExternalNotify', recordType: 'notification' } }, async (request, reply) => audited(reply, await misc.sendExternalTest(writeCtx(request))))

  /* ----- kayıtlı görünümler (WP-15): yalnız CEO ----- */
  app.get('/views', { config: { action: 'readSavedViews', recordType: 'saved_view' } }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    return await misc.listSavedViews(parse(ListSavedViewsQuery, request.query))
  })

  app.post('/views', { config: { action: 'createSavedView', recordType: 'saved_view', idem: 'create' } }, async (request, reply) => {
    const body = audited(reply, await misc.createSavedView(writeCtx(request), parse(SavedViewInput, request.body)))
    return reply.code(201).send(body)
  })

  app.delete(`/views/:id(${KEY})`, { config: { action: 'deleteSavedView', recordType: 'saved_view' } }, async (request, reply) => {
    audited(reply, await misc.deleteSavedView(writeCtx(request), param(request)))
    return reply.code(204).send()
  })

  /* ----- arayüz tercihleri: yalnız CEO (İşler'de son seçilen görünüm) ----- */
  app.get('/ui-prefs', { config: { action: 'readUiPrefs', recordType: 'ui_pref' } }, async (_request, reply) => {
    reply.header('cache-control', 'no-store')
    return await misc.getUiPrefs()
  })

  app.put('/ui-prefs/:key', { config: { action: 'setUiPref', recordType: 'ui_pref', idParam: 'key' } }, async (request, reply) => {
    const key = parse(UiPrefKey, param(request, 'key'))
    return audited(reply, await misc.setUiPref(writeCtx(request), key, parse(UiPrefInput, request.body).value))
  })

  app.get('/counters', { config: { action: 'readCounters', recordType: 'counter' } }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    return await misc.counters(principalOf(request), parse(CountersQuery, request.query).project)
  })

  /* ----- denetim (müşteri görünümünde 404, §20.7) ----- */
  app.get('/audit', { config: { ...READ('audit'), hiddenInCustomerView: true } }, async (request) => {
    assertCursorShape(query(request).cursor)
    return await misc.listAudit(principalOf(request), parse(ListAuditQuery, request.query))
  })

  app.get('/audit/facets', { config: { ...READ('audit'), hiddenInCustomerView: true } }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    return await misc.auditFacets(principalOf(request))
  })

  app.get('/audit/verify', { config: { action: 'verifyAudit', recordType: 'audit', hiddenInCustomerView: true } }, async (_request, reply) => {
    reply.header('cache-control', 'no-store')
    return await misc.verify()
  })

  /* ----- bağ zinciri ----- */
  app.get(`/records/:type(question|questions|decision|decisions|spec|specs|issue|issues)/:id(${KEY})/chain`, { config: READ('record') }, async (request) => {
    const type = NODE_TYPES[param(request, 'type')]
    if (!type) throw new AppError(404, 'not_found', 'Not found', 'The resource does not exist.')
    return await misc.chain(principalOf(request), type, param(request))
  })

  /* ----- görünürlük (K-33): yalnız CEO ----- */
  for (const type of Object.keys(VISIBILITY_TABLES) as VisibilityType[]) {
    app.patch(`/${type}/:id(${KEY})/visibility`, { config: { action: 'setVisibility', recordType: VISIBILITY_TABLES[type][0], idem: 'optional' } }, async (request, reply) => {
      const match = ifMatchOf(request)
      const w = audited(reply, await misc.setVisibility(writeCtx(request), type, param(request), parse(SetVisibilityInput, request.body).visibility, match))
      setEtag(reply, w.id, w.rowVersion)
      return w
    })
  }
}
