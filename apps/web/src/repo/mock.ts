import { createMockSignatureSource } from '../mocks/signatureSource'
import { awaitsTabtab } from '../features/specs/signHelpers'
import type { AuditEvent, NotifyPrefsValue, Spec } from '@tabtab/domain'
import { AGENCY_GATE_AGENT_ID, AGENCY_GATE_SCOPES, DEFAULT_NOTIFY_PREFS, gateIndependence, hashBody, normalizePrefs } from '@tabtab/domain'
import { isLegacyGateToken } from '../features/dashboard/agentsLib'
import { versionBody } from '../features/specs/mocks'
import { computeCounts } from '../mocks/selectors'
import { dependencyRefusal, useStore } from '../mocks/store'
import { RELATION_CYCLE_TEXT, RULE_FALLBACK_TEXT } from './messages'
import { applyAuditParams } from './auditParams'
import { ulid } from './ulid'
import { fail, succeed, type AgentAccount, type AgentToken, type ArchivePreview, type Project, type Repo, type SavedViewInfo, type SpecView } from './types'

const FORBIDDEN = () => fail('forbidden', 'İşlem reddedildi.', 403)
const UNSUPPORTED = async () => fail('unsupported', 'Mock modunda bu işlem yok.', 501)
const NOT_FOUND = (what: string) => fail('not_found', `${what} bulunamadı.`, 404)

/** Domain `Spec`'ten sunucu alanlarını türetir (sürüm numarası, gövde özeti). */
export function toSpecView(s: Spec): SpecView {
  const total = s.versions.length
  // Mock'ta sunucu yoktur: KR-1 alanları aynı domain kuralıyla hesaplanır (http'de sunucudan gelir).
  const ind = gateIndependence(s)
  return { ...s, gateIndependence: ind.level, sharedTokenGates: ind.sharedGates, gateAgents: s.gateAgents ?? {}, versionN: total, bodyHash: hashBody(s.body), signatureValid: null, versions: s.versions.map((v, i) => ({ ...v, n: total - i })) }
}

/** Mock modunda gösterilen örnek anahtar (gerçek bir sır değil). */
const MOCK_RECOVERY_KEY = 'örnek anahtar yalnız deneme için sekiz sözcük burada'

/** Bugünkü zustand store'unu sarar (davranış aynı). Bileşen testleri ve `/_kit` için. Oturum her zaman açık. */
export function createMockRepo(): Repo {
  const st = () => useStore.getState()
  // Mock'ta ayrı arşiv zamanı yok: arşivli projede son güncelleme anı, değilse null.
  const withArchivedAt = (p: Project): Project => ({ ...p, archivedAt: p.status === 'archived' ? p.updatedAt : null })
  const archiveCountsOf = (projectId: string): ArchivePreview => ({
    openQuestions: st().questions.filter((q) => q.projectId === projectId && q.status === 'open').length,
    pendingApprovals: st().approvals.filter((a) => a.projectId === projectId && a.status === 'pending').length,
    pendingSignatures: st().specs.filter((x) => x.projectId === projectId && awaitsTabtab(x)).length,
    activeClaims: 0,
  })
  const tokens = new Map<string, AgentToken[]>()
  const limits = new Map<string, Pick<AgentAccount, 'dailyRequestLimit' | 'dailyWriteLimit' | 'questionRules'>>()
  const account = (id: string, displayName: string, paused: boolean): AgentAccount => ({ id, displayName, pausedAt: paused ? new Date().toISOString() : null, tokens: tokens.get(id) ?? [], dailyRequestLimit: null, dailyWriteLimit: null, ...limits.get(id), usage: [] })
  let notifyPrefs: NotifyPrefsValue = DEFAULT_NOTIFY_PREFS
  let savedViews: SavedViewInfo[] = []

  const signature = createMockSignatureSource()

  return {
    auth: {
      me: async () => succeed({ kind: 'ceo' as const, customerView: st().customerView }),
      status: async () => succeed({ adminExists: true, setupCodeRequired: false, passkeyLogin: false }),
      login: async () => succeed(undefined),
      loginWithPasskey: async () => succeed(undefined),
      setupAdmin: async () => succeed({ recoveryKey: MOCK_RECOVERY_KEY }),
      changePassword: async () => succeed(undefined),
      resetPassword: async () => succeed({ recoveryKey: MOCK_RECOVERY_KEY }),
      enroll: async () => succeed(undefined),
      recover: async () => succeed(undefined),
      logout: async () => succeed(undefined),
      setCustomerView: async (on) => {
        st().setCustomerView(on)
        return succeed(on)
      },
    },
    projects: {
      // Arşivli projeler varsayılan olarak listede yok (REQ-3); `archivedAt` mock'ta durumdan türetilir (son güncelleme anı).
      list: async (opts) => succeed(st().projects.filter((p) => opts?.includeArchived || p.status !== 'archived').map(withArchivedAt)),
      get: async (id) => {
        const p = st().projects.find((x) => x.id === id)
        return p ? succeed(withArchivedAt(p)) : fail('not_found', 'Proje bulunamadı.', 404)
      },
      create: async (input) => {
        const p = st().createProject(input)
        return p ? succeed(p) : FORBIDDEN()
      },
      update: async (id, patch) => {
        st().updateProject(id, patch)
        const p = st().projects.find((x) => x.id === id)
        return p ? succeed(p) : fail('not_found', 'Proje bulunamadı.', 404)
      },
      archive: async (id) => {
        st().updateProject(id, { status: 'archived' })
        const p = st().projects.find((x) => x.id === id)
        if (!p) return fail('not_found', 'Proje bulunamadı.', 404)
        return succeed({ project: withArchivedAt(p), archiveCounts: { ...archiveCountsOf(id) } })
      },
      unarchive: async (id) => {
        st().updateProject(id, { status: 'active' })
        const p = st().projects.find((x) => x.id === id)
        return p ? succeed(withArchivedAt(p)) : fail('not_found', 'Proje bulunamadı.', 404)
      },
      archivePreview: async (id) => (st().projects.some((x) => x.id === id) ? succeed(archiveCountsOf(id)) : fail('not_found', 'Proje bulunamadı.', 404)),
    },
    issues: {
      activity: UNSUPPORTED,
      setWipLimit: async (projectId, stateId, limit) => {
        const s = st().setStateWip(projectId, stateId, limit)
        return s ? succeed(s) : FORBIDDEN()
      },
      page: UNSUPPORTED,
      list: async () => succeed(st().issues),
      get: async (id) => {
        // Sunucu gibi kimlik ya da anahtar.
        const i = st().issues.find((x) => x.id === id || x.key === id)
        return i ? succeed(i) : NOT_FOUND('İş')
      },
      meta: async () => succeed({ states: st().issueStates, labels: st().labels, cycles: st().cycles, modules: st().modules }),
      create: async (input) => {
        const i = st().createIssue(input)
        return i ? succeed(i) : FORBIDDEN()
      },
      update: async (id, patch) => {
        const ok = st().updateIssue(id, patch)
        const i = st().issues.find((x) => x.id === id)
        return ok && i ? succeed(i) : FORBIDDEN()
      },
      bulk: async (ids, patch) => succeed(st().bulkUpdate(ids, patch)),
      archive: async (id) => {
        const ok = st().archiveIssue(id)
        const i = st().issues.find((x) => x.id === id)
        return ok && i ? succeed(i) : FORBIDDEN()
      },
      setParent: async (id, parentId) => {
        const ok = st().setIssueParent(id, parentId)
        const i = st().issues.find((x) => x.id === id)
        return ok && i ? succeed(i) : FORBIDDEN()
      },
      addRelation: async (id, type, target) => {
        const a = st().issues.find((x) => x.id === id)
        const b = st().issues.find((x) => x.id === target)
        const cycle = a && b ? dependencyRefusal(st().issues, a, b, type) : null
        const exists = a?.relations.some((r) => r.issueId === target && r.type === type)
        if (st().addRelation(id, type, target)) return succeed(null)
        if (cycle) return fail('rule_violation', RELATION_CYCLE_TEXT, 409)
        return exists ? fail('rule_violation', RULE_FALLBACK_TEXT, 409) : FORBIDDEN()
      },
      removeRelation: async (id, target) => (st().removeRelation(id, target) ? succeed(null) : FORBIDDEN()),
      addComment: async (id, text) => (st().addIssueComment(id, text) ? succeed(null) : FORBIDDEN()),
    },
    questions: {
      page: UNSUPPORTED,
      list: async () => succeed(st().questions),
      get: async (id) => {
        const q = st().questions.find((x) => x.id === id)
        return q ? succeed(q) : NOT_FOUND('Soru')
      },
      answer: async (id, input) => {
        st().answerQuestion(id, input)
        const q = st().questions.find((x) => x.id === id)
        return q && q.answer ? succeed(q) : FORBIDDEN()
      },
      clarify: async (id, text) => {
        const done = st().requestClarification(id, text)
        const q = st().questions.find((x) => x.id === id)
        return done && q ? succeed(q) : FORBIDDEN()
      },
      answerTyped: async (id, input) => {
        const done = st().answerTypedQuestion(id, input)
        const q = st().questions.find((x) => x.id === id)
        return done && q ? succeed(q) : FORBIDDEN()
      },
      saveDraft: async (id, input) => {
        const done = st().saveQuestionDraft(id, input)
        const q = st().questions.find((x) => x.id === id)
        return done && q ? succeed(q) : FORBIDDEN()
      },
      comment: async (id, text) => (st().addComment('question', id, text) ? succeed(null) : FORBIDDEN()),
      toDecision: async (id) => {
        const did = st().convertQuestionToDecision(id)
        const d = did ? st().decisions.find((x) => x.id === did) : undefined
        return d ? succeed(d) : FORBIDDEN()
      },
    },
    decisions: {
      page: UNSUPPORTED,
      list: async () => succeed(st().decisions),
      get: async (id) => {
        const d = st().decisions.find((x) => x.id === id)
        return d ? succeed(d) : NOT_FOUND('Karar')
      },
      accept: async (id, optionId) => {
        const ok = st().acceptDecision(id, optionId)
        const d = st().decisions.find((x) => x.id === id)
        return ok && d ? succeed(d) : FORBIDDEN()
      },
      supersede: async (id, input) => {
        const nid = st().supersedeDecision(id, input)
        const d = nid ? st().decisions.find((x) => x.id === nid) : undefined
        return d ? succeed(d) : FORBIDDEN()
      },
      createSpec: async (id, input) => {
        const sid = st().createSpecFromDecision(id, input)
        const s = sid ? st().specs.find((x) => x.id === sid) : undefined
        return s ? succeed(s) : FORBIDDEN()
      },
      comment: async (id, text) => (st().addComment('decision', id, text) ? succeed(null) : FORBIDDEN()),
    },
    specs: {
      ...signature,
      page: UNSUPPORTED,
      list: async () => succeed(st().specs.map(toSpecView)),
      get: async (id) => {
        const s = st().specs.find((x) => x.id === id)
        return s ? succeed(toSpecView(s)) : NOT_FOUND('Spec')
      },
      versionBody: async (id, n) => {
        const s = st().specs.find((x) => x.id === id)
        if (!s) return NOT_FOUND('Spec')
        const v = toSpecView(s).versions.find((x) => x.n === n)
        return v ? succeed(versionBody(s, v.version)) : NOT_FOUND('Sürüm')
      },
      sign: async (id, shown) => {
        const s = st().specs.find((x) => x.id === id)
        if (!s) return NOT_FOUND('Spec')
        if (s.body !== shown.body) return fail('stale_spec', 'Spec metni değişti; güncel hali yüklendi. İmzayı yeniden başlatın.', 412)
        const r = st().signSpec(id)
        return r.ok ? succeed({ unblocked: r.unblocked }) : fail('rule_violation', r.reason, 409)
      },
      requestChange: async (id, reason) => {
        const ok = st().requestSpecChange(id, reason)
        const s = st().specs.find((x) => x.id === id)
        return ok && s ? succeed(toSpecView(s)) : FORBIDDEN()
      },
      reject: async (id, reason) => {
        const ok = st().rejectSpec(id, reason)
        const s = st().specs.find((x) => x.id === id)
        return ok && s ? succeed(toSpecView(s)) : FORBIDDEN()
      },
      comment: async (id, text) => {
        const s = st().specs.find((x) => x.id === id)
        if (!s || !text.trim()) return FORBIDDEN()
        useStore.setState((x) => ({ specs: x.specs.map((y) => (y.id === id ? { ...y, comments: [...y.comments, { id: ulid(), author: 'ceo', text: text.trim(), at: new Date().toISOString() }] } : y)) }))
        return succeed(null)
      },
    },
    approvals: {
      page: UNSUPPORTED,
      list: async () => succeed(st().approvals),
      decide: async (id, decision, note) => {
        const ok = st().decideApproval(id, decision, note)
        const a = st().approvals.find((x) => x.id === id)
        return ok && a ? succeed(a) : FORBIDDEN()
      },
    },
    expectations: {
      page: UNSUPPORTED,
      list: async () => succeed(st().expectations),
      complete: async (id, note) => {
        st().completeExpectation(id, note)
        const e = st().expectations.find((x) => x.id === id)
        return e && e.status === 'done' ? succeed(e) : FORBIDDEN()
      },
    },
    notifications: {
      page: UNSUPPORTED,
      list: async () => succeed(st().notifications),
      markRead: async (id) => {
        st().markNotificationRead(id)
        return succeed(null)
      },
      markAllRead: async () => {
        st().markAllNotificationsRead()
        return succeed(null)
      },
      prefs: async () => succeed(notifyPrefs),
      savePrefs: async (p) => {
        notifyPrefs = normalizePrefs(p)
        return succeed(notifyPrefs)
      },
      // Mock'ta dış bildirim yapılandırılmamıştır (özellik görünmez).
      externalStatus: async () => succeed({ email: { configured: false, to: [] }, ntfy: { configured: false }, deliveries: [] }),
      externalTest: async () => succeed({ results: [] }),
    },
    audit: {
      page: async (params, cursor, limit = 100) => {
        const all = applyAuditParams(st().audit, params)
        const start = cursor ? Number(cursor) : 0
        const next = start + limit
        return succeed({ items: all.slice(start, next), nextCursor: next < all.length ? String(next) : null, total: all.length })
      },
      facets: async () => {
        const uniq = (f: (e: AuditEvent) => string) => [...new Set(st().audit.map(f))].sort((a, b) => a.localeCompare(b, 'tr'))
        return succeed({ actors: uniq((e) => e.actor), actions: uniq((e) => e.action) })
      },
      verify: async () => succeed({ ok: true, checked: st().audit.length, acceptedLosses: [] }),
    },
    counters: {
      get: async (scope) => {
        const s = st()
        return succeed(computeCounts(s, { customerView: s.customerView, ...(scope?.length ? { scope: [...scope] } : {}) }))
      },
    },
    // Mock modunda sohbet store'dadır (ChatPage); bu modül yalnız arayüzü doldurur.
    chat: {
      channels: async () => succeed({ items: [], totalUnread: 0 }),
      messages: async () => succeed({ items: [], nextBefore: null, lastSeq: 0 }),
      send: async () => FORBIDDEN(),
      convert: async () => FORBIDDEN(),
      upload: async () => FORBIDDEN(),
      markRead: async () => succeed({ cursor: 0, unread: 0 }),
      recordChannel: async () => FORBIDDEN(),
    },
    planning: {
      page: UNSUPPORTED,
      list: async (key) => succeed(st()[key] as never),
      markReportRead: async (id) => {
        st().markReportRead(id)
        const r = st().reports.find((x) => x.id === id)
        return r ? succeed(r) : NOT_FOUND('Rapor')
      },
      linkDelivery: async (id, issueIds) => {
        const ok = st().linkDelivery(id, issueIds)
        const d = st().deliveries.find((x) => x.id === id)
        return ok && d ? succeed(d) : NOT_FOUND('Teslim')
      },
      setWorkPackagePaused: async (id, paused) => {
        const w = st().workPackages.find((x) => x.id === id)
        if (!w) return NOT_FOUND('İş paketi')
        if (w.paused !== paused) st().toggleWorkPackagePause(id)
        return succeed(st().workPackages.find((x) => x.id === id)!)
      },
    },
    agents: {
      list: async (): Promise<ReturnType<typeof succeed<AgentAccount[]>>> =>
        succeed(st().agents.map((a) => account(a.id, a.role, a.paused))),
      create: async (id, displayName) => succeed({ id, displayName, pausedAt: null, tokens: [] }),
      update: async (agentId, patch) => {
        const a = st().agents.find((x) => x.id === agentId)
        if (!a) return NOT_FOUND('Ajan')
        limits.set(agentId, { ...limits.get(agentId), ...patch })
        return succeed(account(a.id, patch.displayName ?? a.role, a.paused))
      },
      createToken: async (agentId, req) => {
        // Sunucu kuralı (spec-0011 AC-2): write:projects yalnız tüm projeler + en çok 90 gün; ihlal 422 (`scopes` / `ttlDays`).
        if (req.scopes.includes('write:projects')) {
          if (req.projects !== '*') return fail('validation_failed', 'Doğrulama başarısız.', 422, ['scopes'])
          if (req.ttlDays > 90) return fail('validation_failed', 'Doğrulama başarısız.', 422, ['ttlDays'])
        }
        // spec-0040 REQ-1, REQ-2: kapı kapsamı yalnız agency-gate kimliğine; onun listesi `read` içeren alt kümedir ve en çok 90 gündür.
        const gateAgent = agentId === AGENCY_GATE_AGENT_ID
        if (gateAgent ? !req.scopes.includes('read') || req.scopes.some((s) => !AGENCY_GATE_SCOPES.includes(s)) : req.scopes.some((s) => s.startsWith('gate:'))) {
          return fail('validation_failed', 'Doğrulama başarısız.', 422, ['scopes'])
        }
        if (gateAgent && req.ttlDays > 90) return fail('validation_failed', 'Doğrulama başarısız.', 422, ['ttlDays'])
        const id = ulid()
        const exp = new Date(Date.now() + req.ttlDays * 86_400_000).toISOString()
        const t: AgentToken = { id, prefix: `tt_agent_${id.slice(0, 6)}`, scopes: req.scopes, projects: req.projects, expiresAt: exp, lastUsedAt: null, revokedAt: null, pausedAt: null }
        tokens.set(agentId, [...(tokens.get(agentId) ?? []), t])
        return succeed({ tokenId: id, token: `tt_agent_${id}_${'x'.repeat(43)}` })
      },
      revokeToken: async (agentId, tokenId) => {
        tokens.set(agentId, (tokens.get(agentId) ?? []).map((t) => (t.id === tokenId ? { ...t, revokedAt: new Date().toISOString() } : t)))
        return succeed(null)
      },
      pauseToken: async (agentId, tokenId) => {
        tokens.set(agentId, (tokens.get(agentId) ?? []).map((t) => (t.id === tokenId && !t.revokedAt ? { ...t, pausedAt: new Date().toISOString() } : t)))
        return succeed(null)
      },
      resumeToken: async (agentId, tokenId) => {
        const old = tokens.get(agentId)?.find((t) => t.id === tokenId)
        if (old?.pausedAt && isLegacyGateToken(agentId, old)) return fail('rule_violation', 'Eski kapı yetkili token yeniden açılamaz. İptal edin ya da yeni token açın.', 409)
        tokens.set(agentId, (tokens.get(agentId) ?? []).map((t) => (t.id === tokenId ? { ...t, pausedAt: null } : t)))
        return succeed(null)
      },
    },
    // B3: mock modunda belge ve diyagram ekranları doğrudan store'u kullanır; bu modüller yalnız http içindir.
    docs: {
      list: UNSUPPORTED,
      page: UNSUPPORTED,
      links: UNSUPPORTED,
      get: UNSUPPORTED,
      versions: UNSUPPORTED,
      diff: UNSUPPORTED,
      create: UNSUPPORTED,
      update: UNSUPPORTED,
      proposals: UNSUPPORTED,
      decide: UNSUPPORTED,
      backlinks: UNSUPPORTED,
      templates: UNSUPPORTED,
      renderDot: UNSUPPORTED,
    },
    diagrams: { list: UNSUPPORTED, get: UNSUPPORTED, versions: UNSUPPORTED, diff: UNSUPPORTED, proposals: UNSUPPORTED, decide: UNSUPPORTED, save: UNSUPPORTED, pinThreads: UNSUPPORTED, pin: UNSUPPORTED, reply: UNSUPPORTED, marks: UNSUPPORTED, mark: UNSUPPORTED, templates: UNSUPPORTED, createFromTemplate: UNSUPPORTED, importCompose: UNSUPPORTED, importDrawio: UNSUPPORTED },
    search: { query: async () => succeed([]), run: async () => succeed({ items: [], total: 0, counts: {} }) },
    agentWork: {
      desk: async () => succeed([]),
      claims: async () => succeed([]),
      forceRelease: UNSUPPORTED,
      settings: async () => succeed({ maxActiveClaims: 1, defaultTtlSeconds: 900 }),
      updateSettings: UNSUPPORTED,
      setPaused: UNSUPPORTED,
    },
    dashboard: { summary: UNSUPPORTED },
    summary: { projects: UNSUPPORTED, overview: UNSUPPORTED, cycles: UNSUPPORTED, modules: UNSUPPORTED, plan: UNSUPPORTED, neighbors: UNSUPPORTED, refs: UNSUPPORTED, deliveryContext: UNSUPPORTED },
    plans: { set: UNSUPPORTED, ensure: UNSUPPORTED, summary: UNSUPPORTED, createItem: UNSUPPORTED, patchItem: UNSUPPORTED, deleteItem: UNSUPPORTED, exportUrl: () => '' },
    views: {
      uiPrefs: UNSUPPORTED,
      setUiPref: UNSUPPORTED,
      list: async (list) => succeed(savedViews.filter((v) => !list || v.list === list)),
      create: async (d) => {
        if (savedViews.filter((v) => v.list === d.list).length >= 50) return fail('validation_failed', 'Bu liste için en çok 50 görünüm.', 422)
        const v: SavedViewInfo = { id: ulid(), list: d.list, label: d.label.trim(), query: d.query.replace(/^\?/, ''), createdAt: new Date().toISOString() }
        savedViews = [...savedViews, v]
        return succeed(v)
      },
      remove: async (id) => {
        if (!savedViews.some((v) => v.id === id)) return NOT_FOUND('Görünüm')
        savedViews = savedViews.filter((v) => v.id !== id)
        return succeed(null)
      },
    },
  }
}
