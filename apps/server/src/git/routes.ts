import type { FastifyInstance } from 'fastify'
import { ConnectGitInput, CreateReleaseNotesInput, ListGitCommitsQuery, RepoSpecFileQuery, RequestGitActionInput, SetGithubRepoInput } from '@tabtab/api-contract'
import type { ApiDeps } from '../http/api.js'
import { AppError } from '../http/problem.js'
import { parse } from '../http/route-kit.js'
import { audited, KEY, param, principalOf, writeCtx } from '../http/route-util.js'
import { bearerSources } from '../http/sources.js'

// Git bağlantısı, salt okunur görünümler, eylem isteği, webhook ve güncelleme durumu (spec-0004 §4-5).

const G = (recordType = 'git') => ({ action: 'readRecords', recordType, idParam: 'id', hiddenInCustomerView: true }) as const

export function registerGitRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const git = deps.services.git
  const updates = deps.services.updates
  const gitCi = deps.services.gitCi
  const releaseNotes = deps.services.releaseNotes
  const P = `/projects/:id(${KEY})/git`

  app.get(P, { config: G() }, async (request) => await git.get(principalOf(request), param(request)))
  app.put(P, { config: { action: 'connectGit', recordType: 'project', hiddenInCustomerView: true } }, async (request, reply) => audited(reply, await git.connect(writeCtx(request), param(request), parse(ConnectGitInput, request.body))))
  app.delete(P, { config: { action: 'connectGit', recordType: 'project', hiddenInCustomerView: true } }, async (request, reply) => {
    audited(reply, await git.disconnect(writeCtx(request), param(request)))
    return reply.code(204).send()
  })
  app.post(`${P}/sync`, { config: { action: 'syncGit', recordType: 'project', hiddenInCustomerView: true } }, async (request, reply) => audited(reply, await git.syncByRef(writeCtx(request), param(request))))
  app.get(`${P}/commits`, { config: G('git_commit') }, async (request) => {
    const q = parse(ListGitCommitsQuery, request.query)
    return { items: await git.commits(principalOf(request), param(request), q) }
  })
  app.get(`${P}/branches`, { config: G('git_branch') }, async (request) => ({ items: await git.branches(principalOf(request), param(request)) }))
  app.get(`${P}/specs`, { config: G('git_spec') }, async (request) => await git.repoSpecs(principalOf(request), param(request)))
  app.get(`${P}/specs/file`, { config: G('git_spec') }, async (request) => await git.repoSpecFile(principalOf(request), param(request), parse(RepoSpecFileQuery, request.query).path))
  app.get('/specs/:id([A-Za-z0-9-]{1,40})/git-signature', { config: { action: 'readGitSignature', recordType: 'spec', idParam: 'id', hiddenInCustomerView: true } }, async (request) => await git.specSignature(principalOf(request), param(request)))
  app.get(`${P}/pulls`, { config: G('git_pull') }, async (request) => ({ items: await git.pulls(principalOf(request), param(request)) }))
  app.get(`${P}/actions`, { config: G('git_action') }, async (request) => ({ items: await git.actions(principalOf(request), param(request)) }))
  app.post(`${P}/actions`, { config: { action: 'requestGitAction', recordType: 'git_action', idem: 'create' } }, async (request, reply) => {
    const out = audited(reply, await git.requestAction(writeCtx(request), param(request), parse(RequestGitActionInput, request.body)))
    return reply.code(201).send(out)
  })

  // WP-11: CI sonucu, PR geri bağı, sürüm notu.
  app.get('/issues/:id([A-Za-z0-9-]{1,40})/git', { config: { ...G('git_check'), idParam: 'id' } }, async (request) => await gitCi.issueGit(principalOf(request), param(request)))
  app.put(`${P}/github`, { config: { action: 'setGithubRepo', recordType: 'project', hiddenInCustomerView: true } }, async (request, reply) => {
    audited(reply, await gitCi.setGithubRepo(writeCtx(request), param(request), parse(SetGithubRepoInput, request.body).githubRepo))
    return reply.code(204).send()
  })
  app.post(`${P}/ci/poll`, { config: { action: 'pollGitCi', recordType: 'project', hiddenInCustomerView: true } }, async (request, reply) => audited(reply, await gitCi.pollByRef(writeCtx(request), param(request))))
  app.post(`${P}/release-notes`, { config: { action: 'createReleaseNotes', recordType: 'document', hiddenInCustomerView: true } }, async (request, reply) => {
    const out = audited(reply, await releaseNotes.create(writeCtx(request), param(request), parse(CreateReleaseNotesInput, request.body)))
    return reply.code(201).send(out)
  })

  // Webhook: kimliksiz (`auth: 'public'`) ama (1) yalnız izinli yerel kaynak, (2) gövde üzerinde HMAC. Ham gövde için bu
  // kapsüle özel `application/json` ayrıştırıcısı (tampon) kullanılır; öteki rotalar etkilenmez.
  const allowed = bearerSources(deps.config.bearerSources)
  void app.register(async (sub) => {
    sub.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body))
    sub.post(`${P}/webhook`, { config: { auth: 'public' } }, async (request, reply) => {
      if (!allowed(request.ip)) throw new AppError(403, 'forbidden', 'Forbidden', 'Webhook source not allowed.')
      const sig = request.headers['x-tabtab-signature']
      const ev = request.headers['x-github-event']
      await git.webhook(param(request), request.body as Buffer, typeof sig === 'string' ? sig : undefined, typeof ev === 'string' ? ev : undefined)
      return reply.code(204).send()
    })
  })

  app.get('/system/update', { config: { action: 'viewUpdates', recordType: 'system', hiddenInCustomerView: true } }, async () => await updates.status())
}
