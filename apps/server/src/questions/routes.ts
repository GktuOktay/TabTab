import type { FastifyInstance } from 'fastify'
import { AcceptDecisionInput, AckAnswersInput, AnswerQuestionInput, AnswersQuery, CreateCommentInput, CreateQuestionInput, CreateSpecFromDecisionInput, ListDecisionsQuery, ListQuestionsQuery, ReplyToQuestionInput, ReportChangeInput, RequestClarificationInput, SaveDraftInput, SupersedeDecisionInput, TypedAnswerInput, WithdrawQuestionInput } from '@tabtab/api-contract'
import { ifMatchOf, setEtag } from '../core/etag.js'
import { assertCursorShape } from '../core/paging.js'
import { asAsync } from '../db/async.js'
import type { ApiDeps } from '../http/api.js'
import { parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, query, READ, writeCtx } from '../http/route-util.js'

// Sorular, kararlar, yorumlar (spec-0001 §8.2 "Sorular, kararlar, yorumlar"; T-18). Yetki matrisi `config.action` ile
// api.ts preHandler'ında (ajan CEO-only eylemde 403 + denetim); burada ayrıştırma, servis çağrısı ve başlıklar vardır.

export function registerQuestionRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const questions = asAsync(deps.services.questions)
  const decisions = asAsync(deps.services.decisions)
  const comments = asAsync(deps.services.comments)
  const specs = asAsync(deps.services.specs)

  app.get('/questions', { config: READ('question') }, async (request) => {
    assertCursorShape(query(request).cursor)
    const v = parse(ListQuestionsQuery, request.query)
    return await questions.list(principalOf(request), { project: v.project, status: v['f.status'], phase: v['f.phase'], asker: v['f.asker'], round: v['f.round'], q: v['f.q'], from: v.from, to: v.to, sort: v.sort, cursor: v.cursor, limit: v.limit })
  })

  app.post('/questions', { config: { action: 'createQuestion', recordType: 'question', idem: 'create' } }, async (request, reply) => {
    const { row, body } = audited(reply, await questions.create(writeCtx(request), parse(CreateQuestionInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  app.get(`/questions/:id(${KEY})`, { config: READ('question') }, async (request, reply) => {
    const { row, body } = await questions.get(principalOf(request), param(request), query(request).project as string | undefined)
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post(`/questions/:id(${KEY})/answer`, { config: { action: 'answerQuestion', recordType: 'question', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await questions.answer(writeCtx(request), param(request), parse(AnswerQuestionInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return body
  })

  // WP-12: tipli cevap, yarım tur taslağı, "cevabınla değiştirdim".
  app.post(`/questions/:id(${KEY})::answer-typed`, { config: { action: 'answerQuestion', recordType: 'question', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await questions.answerTyped(writeCtx(request), param(request), parse(TypedAnswerInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.put(`/questions/:id(${KEY})/draft`, { config: { action: 'saveQuestionDraft', recordType: 'question' } }, async (request, reply) => {
    const { row, body } = audited(reply, await questions.saveDraft(writeCtx(request), param(request), parse(SaveDraftInput, request.body)))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post(`/questions/:id(${KEY})/changes`, { config: { action: 'reportChangeFromAnswer', recordType: 'question', idem: 'optional' } }, async (request, reply) => {
    const { row, body, reportId } = audited(reply, await questions.reportChange(writeCtx(request), param(request), parse(ReportChangeInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body.changeReports?.find((c) => c.id === reportId))
  })

  app.post(`/questions/:id(${KEY})::clarify`, { config: { action: 'requestClarification', recordType: 'question', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await questions.requestClarification(writeCtx(request), param(request), parse(RequestClarificationInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post(`/questions/:id(${KEY})::reply`, { config: { action: 'replyToQuestion', recordType: 'question', idem: 'optional' } }, async (request, reply) => {
    const { row, body } = audited(reply, await questions.reply(writeCtx(request), param(request), parse(ReplyToQuestionInput, request.body)))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post(`/questions/:id(${KEY})::withdraw`, { config: { action: 'withdrawQuestion', recordType: 'question', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await questions.withdraw(writeCtx(request), param(request), parse(WithdrawQuestionInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post(`/questions/:id(${KEY})::to-decision`, { config: { action: 'convertQuestionToDecision', recordType: 'question', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await questions.toDecision(writeCtx(request), param(request), match))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  /* ----- cevap imleci ----- */
  app.get('/answers', { config: READ('answer') }, async (request) => {
    const v = parse(AnswersQuery, request.query)
    return await questions.answersSince(principalOf(request), v.since)
  })

  app.post('/answers::ack', { config: READ('answer') }, async (request) => await questions.ack(principalOf(request), parse(AckAnswersInput, request.body).upTo))

  /* ----- kararlar ----- */
  app.get('/decisions', { config: READ('decision') }, async (request) => {
    assertCursorShape(query(request).cursor)
    const v = parse(ListDecisionsQuery, request.query)
    return await decisions.list(principalOf(request), { project: v.project, status: v['f.status'], q: v['f.q'], from: v.from, to: v.to, sort: v.sort, cursor: v.cursor, limit: v.limit })
  })

  app.get(`/decisions/:id(${KEY})`, { config: READ('decision') }, async (request, reply) => {
    const { row, body } = await decisions.get(principalOf(request), param(request), query(request).project as string | undefined)
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post(`/decisions/:id(${KEY})::accept`, { config: { action: 'acceptDecision', recordType: 'decision', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await decisions.accept(writeCtx(request), param(request), parse(AcceptDecisionInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return body
  })

  app.post(`/decisions/:id(${KEY})::supersede`, { config: { action: 'supersedeDecision', recordType: 'decision', idem: 'optional' } }, async (request, reply) => {
    const match = ifMatchOf(request)
    const { row, body } = audited(reply, await decisions.supersede(writeCtx(request), param(request), parse(SupersedeDecisionInput, request.body), match))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(body)
  })

  app.post(`/decisions/:id(${KEY})::create-spec`, { config: { action: 'createSpecFromDecision', recordType: 'decision', idem: 'optional' } }, async (request, reply) => {
    const { row, view } = audited(reply, await specs.createFromDecision(writeCtx(request), param(request), parse(CreateSpecFromDecisionInput, request.body)))
    setEtag(reply, row.id, row.version)
    return reply.code(201).send(view)
  })

  /* ----- yorumlar (K-19) ----- */
  for (const [path, type] of [
    ['questions', 'question'],
    ['decisions', 'decision'],
    ['specs', 'spec'],
  ] as const) {
    app.post(`/${path}/:id(${KEY})/comments`, { config: { action: 'addComment', recordType: type } }, async (request, reply) => {
      const body = audited(reply, await comments.add(writeCtx(request), type, param(request), parse(CreateCommentInput, request.body)))
      return reply.code(201).send(body)
    })
  }
}
