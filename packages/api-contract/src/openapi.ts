import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi'
import { z, Ulid } from './common.js'
import { Problem, type ErrorStatus } from './errors.js'
import { IfMatchHeader, IdempotencyHeader, IdempotencyRequiredHeader } from './headers.js'
import * as sys from './system.js'
import * as prj from './projects.js'
import * as iss from './issues.js'
import * as qst from './questions.js'
import * as qx from './questions-extra.js'
import * as spc from './specs.js'
import * as apr from './approvals.js'
import * as git from './git.js'
import * as pol from './policies.js'
import * as upd from './updates.js'
import * as cht from './chat.js'
import * as cx from './chat-extra.js'
import * as crc from './chat-record.js'
import * as doc from './documents.js'
import * as dx from './docs-extra.js'
import * as dgm from './diagrams.js'
import * as dgx from './diagram-extra.js'
import * as topo from './topology.js'
import * as fil from './files.js'
import * as sch from './search.js'
import * as stp from './setup.js'
import * as pnp from './penpot.js'
import * as npf from './notify-prefs.js'
import * as pln from './planning.js'
import * as awk from './agentwork.js'
import * as rnr from './runner.js'
import * as cap from './capture.js'
import * as gci from './git-ci.js'
import * as pln8 from './plans.js'
import * as dsh from './dashboard.js'
import * as sum from './summary.js'
import * as vws from './views.js'
import * as ins from './insight.js'
import * as gls from './glossary.js'
import * as akt from './agent-kit.js'
import * as dgi from './diagram-import.js'
import * as dig from './digest.js'
import * as xfr from './transfer.js'

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'
/** C = CEO oturumu, W = + WebAuthn, A = ajan token'ı. */
type Auth = 'none' | 'C' | 'CW' | 'A' | 'CA'
type Idem = 'none' | 'optional' | 'required'

interface Route {
  method: Method
  path: string
  tag: string
  summary: string
  auth: Auth
  /** Yol parametreleri; verilmezse `{id}` varsa Ulid. */
  params?: z.ZodObject
  query?: z.ZodObject
  body?: z.ZodType
  /** `multipart/form-data` gövdesi (dosya yükleme). */
  multipart?: z.ZodType
  ifMatch?: boolean
  idempotency?: Idem
  /** durum -> şema (null = gövdesiz). */
  ok: Record<number, z.ZodType | null>
  errors?: ErrorStatus[]
  description?: string
}

const TITLES: Partial<Record<number, string>> = {
  200: 'OK',
  201: 'Created',
  204: 'No content',
}

export function buildRegistry(): OpenAPIRegistry {
  const r = new OpenAPIRegistry()

  r.registerComponent('securitySchemes', 'cookieAuth', { type: 'apiKey', in: 'cookie', name: '__Host-tt_sid', description: 'CEO oturumu. Yazma uçlarında X-CSRF-Token ve Origin gerekir.' })
  r.registerComponent('securitySchemes', 'csrfToken', { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' })
  r.registerComponent('securitySchemes', 'agentBearer', { type: 'http', scheme: 'bearer', description: 'Ajan token\'ı: Authorization: Bearer tt_agent_…' })

  const idParam = z.object({ id: Ulid })

  function add(def: Route): void {
    const security: Array<Record<string, string[]>> =
      def.auth === 'none' ? [] : def.auth === 'A' ? [{ agentBearer: [] }] : def.auth === 'CA' ? [{ cookieAuth: [], csrfToken: [] }, { agentBearer: [] }] : [{ cookieAuth: [], csrfToken: [] }]
    const hasId = def.path.includes('{id}')
    const request: NonNullable<Parameters<OpenAPIRegistry['registerPath']>[0]['request']> = {}
    if (def.params ?? hasId) request.params = def.params ?? idParam
    if (def.query) request.query = def.query
    const headers: z.ZodObject[] = []
    if (def.ifMatch) headers.push(IfMatchHeader)
    if (def.idempotency === 'required') headers.push(IdempotencyRequiredHeader)
    else if (def.idempotency === 'optional') headers.push(IdempotencyHeader)
    if (headers.length > 0) request.headers = headers.reduce((a, b) => a.extend(b.shape)) as never
    if (def.body) request.body = { required: true, content: { 'application/json': { schema: def.body } } }
    if (def.multipart) request.body = { required: true, content: { 'multipart/form-data': { schema: def.multipart } } }

    const responses: Record<string, object> = {}
    for (const [status, schema] of Object.entries(def.ok)) {
      responses[status] = schema
        ? { description: TITLES[Number(status)] ?? 'OK', content: { 'application/json': { schema } } }
        : { description: TITLES[Number(status)] ?? 'OK' }
    }
    const errs = new Set<ErrorStatus>(def.errors ?? [])
    if (def.auth !== 'none') errs.add(401)
    if (def.ifMatch) {
      errs.add(412)
      errs.add(428)
    }
    if (def.body || def.query || def.multipart) errs.add(422)
    if (def.idempotency === 'required') errs.add(428)
    if (def.auth !== 'none') errs.add(429)
    for (const status of [...errs].sort()) {
      responses[String(status)] = { description: 'Problem', content: { 'application/problem+json': { schema: Problem } } }
    }
    r.registerPath({
      method: def.method,
      path: def.path,
      tags: [def.tag],
      summary: def.summary,
      description: def.description,
      security,
      request,
      responses: responses as never,
    })
  }

  /* ---------- sistem ve kimlik ---------- */
  add({ method: 'get', path: '/healthz', tag: 'system', summary: 'Canlılık', auth: 'none', ok: { 200: sys.Healthz } })
  add({ method: 'get', path: '/readyz', tag: 'system', summary: 'Hazırlık', auth: 'none', ok: { 200: sys.Readyz }, errors: [503] })
  add({ method: 'get', path: '/version', tag: 'system', summary: 'Sürüm', auth: 'none', ok: { 200: sys.VersionInfo } })
  add({ method: 'get', path: '/openapi.json', tag: 'system', summary: 'OpenAPI 3.1 belgesi', auth: 'CA', ok: { 200: z.record(z.string(), z.unknown()) } })
  add({ method: 'get', path: '/auth/status', tag: 'auth', summary: 'Giriş durumu (admin var mı, kurulum kodu gerekir mi)', auth: 'none', ok: { 200: sys.AuthStatus } })
  add({ method: 'post', path: '/auth/setup-admin', tag: 'auth', summary: 'İlk süper admini oluştur', auth: 'none', body: sys.SetupAdminRequest, ok: { 200: sys.SetupAdminResponse }, errors: [403, 409, 422, 429], description: 'Yalnız süper admin yokken; kodsuz kurulum yalnız boş veritabanında ve izinli adresten (loopback ya da yerel kipte TABTAB_SETUP_OPEN_SOURCE), aksi halde sunucu günlüğündeki tek kullanımlık kurulum koduyla (yoksa 403). Oturum açar: Set-Cookie + csrfToken. Kurtarma anahtarını bir kez döner. İkinci çağrı 409.' })
  add({ method: 'post', path: '/auth/login', tag: 'auth', summary: 'Kullanıcı adı + parola ile giriş', auth: 'none', body: sys.PasswordLoginRequest, ok: { 200: sys.LoginVerifyResponse }, errors: [401, 429], description: 'Başarısız denemelerde artan bekleme (kilit, `429` + Retry-After). Set-Cookie: __Host-tt_sid; gövdede csrfToken.' })
  add({ method: 'post', path: '/auth/password', tag: 'auth', summary: 'Parolayı değiştir', auth: 'C', body: sys.ChangePasswordRequest, ok: { 204: null }, errors: [401, 422, 429], description: 'Mevcut parola şart (yeniden doğrulama). Diğer oturumlar düşer.' })
  add({ method: 'post', path: '/auth/password/reset', tag: 'auth', summary: 'Parolayı sıfırla (kurtarma anahtarı ya da host CLI kodu)', auth: 'none', body: sys.ResetPasswordRequest, ok: { 200: sys.ResetPasswordResponse }, errors: [401, 422, 429], description: '`code` alanı kurtarma anahtarı (süresiz) ya da host konsolunda `reset-password` ile üretilen koddur (10 dk, tek kullanım). Tüm oturumlar düşer; yeni anahtar bir kez döner.' })
  add({ method: 'get', path: '/auth/recovery-key', tag: 'auth', summary: 'Kurtarma anahtarı var mı', auth: 'C', ok: { 200: sys.RecoveryKeyStatus }, errors: [401, 404] })
  add({ method: 'post', path: '/auth/recovery-key', tag: 'auth', summary: 'Kurtarma anahtarı oluştur ya da yenile', auth: 'C', body: sys.RecoveryKeyRequest, ok: { 200: sys.RecoveryKeyResponse }, errors: [401, 403, 404, 422, 429], description: 'Mevcut parola şart. Eski anahtar geçersiz olur; yenisi bir kez döner.' })
  add({ method: 'post', path: '/auth/register/options', tag: 'auth', summary: 'Passkey kayıt seçenekleri', auth: 'none', body: sys.RegisterOptionsRequest, ok: { 200: sys.RegisterOptionsResponse }, errors: [429] })
  add({ method: 'post', path: '/auth/register/verify', tag: 'auth', summary: 'Passkey kaydını doğrula', auth: 'none', body: sys.RegisterVerifyRequest, ok: { 200: sys.RegisterVerifyResponse }, errors: [400, 409] })
  add({ method: 'post', path: '/auth/login/options', tag: 'auth', summary: 'Giriş seçenekleri', auth: 'none', ok: { 200: sys.LoginOptionsResponse }, errors: [429] })
  add({ method: 'post', path: '/auth/login/verify', tag: 'auth', summary: 'Girişi doğrula', auth: 'none', body: sys.LoginVerifyRequest, ok: { 200: sys.LoginVerifyResponse }, errors: [429], description: 'Set-Cookie: __Host-tt_sid; gövdede csrfToken.' })
  add({ method: 'post', path: '/auth/logout', tag: 'auth', summary: 'Çıkış', auth: 'C', ok: { 204: null } })
  add({ method: 'get', path: '/me', tag: 'auth', summary: 'Geçerli principal', auth: 'CA', ok: { 200: sys.Me } })
  add({ method: 'put', path: '/me/customer-view', tag: 'auth', summary: 'Müşteri görünümü aç/kapat', auth: 'C', body: sys.CustomerViewRequest, ok: { 200: sys.CustomerViewResponse } })
  add({ method: 'get', path: '/credentials', tag: 'auth', summary: 'Passkey listesi', auth: 'C', ok: { 200: z.array(sys.Credential) } })
  add({ method: 'patch', path: '/credentials/{id}', tag: 'auth', summary: 'Passkey adını değiştir', auth: 'CW', params: z.object({ id: z.string().min(1) }), body: sys.RenameCredentialRequest, ok: { 200: sys.Credential }, errors: [404] })
  add({ method: 'delete', path: '/credentials/{id}', tag: 'auth', summary: 'Passkey sil', auth: 'CW', params: z.object({ id: z.string().min(1) }), body: sys.DeleteCredentialRequest, ok: { 204: null }, errors: [403] })
  add({ method: 'get', path: '/projects/{id}/agent-kit', tag: 'agents', summary: 'Ajan kiti: projeye göre doldurulmuş CLAUDE.md, mcp.json.example ve kontrol listesi', auth: 'C', params: z.object({ id: z.string().min(1) }), query: akt.AgentKitQuery, ok: { 200: akt.AgentKit }, errors: [404], description: 'ETag döner. `/projects/{id}/agent-kit.zip` aynı dosyaları zip olarak indirir. Token ya da gizli bilgi içermez.' })
  add({ method: 'get', path: '/agents', tag: 'agents', summary: 'Ajanlar ve token\'lar', auth: 'C', ok: { 200: z.array(sys.AgentView) } })
  add({ method: 'post', path: '/agents', tag: 'agents', summary: 'Ajan oluştur', auth: 'C', body: sys.CreateAgentRequest, ok: { 201: sys.AgentView }, errors: [409] })
  add({ method: 'post', path: '/agents/{id}/tokens', tag: 'agents', summary: 'Token oluştur', auth: 'CW', params: z.object({ id: sys.AgentId }), body: sys.CreateTokenRequest, ok: { 201: sys.CreateTokenResponse }, errors: [403, 409], description: 'Düz token yalnız bu yanıtta döner; gövde idempotency için saklanmaz.' })
  add({ method: 'delete', path: '/agents/{id}/tokens/{tokenId}', tag: 'agents', summary: 'Token iptal', auth: 'C', params: z.object({ id: sys.AgentId, tokenId: Ulid }), body: sys.RevokeTokenRequest, ok: { 204: null }, errors: [404] })
  add({ method: 'post', path: '/agents/{id}/tokens/{tokenId}:pause', tag: 'agents', summary: 'Token\'ı duraklat', auth: 'C', params: z.object({ id: sys.AgentId, tokenId: Ulid }), body: sys.PauseTokenRequest, ok: { 204: null }, errors: [404, 409], description: 'Gerekçe zorunlu; token anında 401 alır, `:resume` ile açılır.' })
  add({ method: 'post', path: '/agents/{id}/tokens/{tokenId}:resume', tag: 'agents', summary: 'Duraklatılmış token\'ı sürdür', auth: 'C', params: z.object({ id: sys.AgentId, tokenId: Ulid }), ok: { 204: null }, errors: [404] })
  add({ method: 'post', path: '/sign/options', tag: 'auth', summary: 'İmza challenge\'ı', auth: 'C', body: sys.SignOptionsRequest, ok: { 200: sys.SignOptionsResponse }, errors: [404, 409] })

  for (const type of spc.VISIBILITY_TYPES) {
    add({ method: 'patch', path: `/${type}/{id}/visibility`, tag: type, summary: `Görünürlüğü değiştir (${type})`, auth: 'C', params: z.object({ id: z.string().min(1).max(64) }), ifMatch: true, idempotency: 'optional', body: spc.SetVisibilityInput, ok: { 200: spc.SetVisibilityResponse }, errors: [404, 409], description: 'Yalnız CEO (K-33); `id` ULID ya da anahtar. Müşteri görünümünde yok (§20.7).' })
  }

  /* ---------- projeler ---------- */
  add({ method: 'get', path: '/projects', tag: 'projects', summary: 'Projeler', auth: 'CA', query: prj.ProjectListQuery, ok: { 200: z.strictObject({ items: z.array(prj.Project), nextCursor: z.string().nullable(), total: z.number().int() }) } })
  add({ method: 'post', path: '/projects', tag: 'projects', summary: 'Proje oluştur', auth: 'C', body: prj.CreateProjectInput, idempotency: 'optional', ok: { 201: prj.ProjectCreated }, errors: [403, 409] })
  add({ method: 'get', path: '/projects/{id}', tag: 'projects', summary: 'Proje', auth: 'CA', ok: { 200: prj.ProjectDetail }, errors: [404] })
  add({ method: 'patch', path: '/projects/{id}', tag: 'projects', summary: 'Proje güncelle', auth: 'C', ifMatch: true, body: prj.ProjectPatch, ok: { 200: prj.ProjectPatched }, errors: [403, 404, 409], description: "Arşivleme: `{status:'archived'}` (yanıtta `archiveCounts`, kiralar aynı işlemde serbest kalır); arşivden çıkarma: `{status:'active'}`. Arşivli projede yalnız `{status:'active'}` kabul edilir, diğerleri 409 `project_archived`; arşivliyi yeniden arşivleme değişiklik ve denetim olayı üretmez. Yalnız CEO." })
  add({ method: 'get', path: '/projects/{id}/archive-preview', tag: 'projects', summary: 'Arşivleme önizlemesi: açık soru, bekleyen onay/imza, etkin kira sayıları', auth: 'C', ok: { 200: prj.ArchiveCounts }, errors: [403, 404], description: 'Yalnız bilgidir; sayılar arşivleme işleminde yeniden hesaplanır. Yalnız CEO.' })
  add({ method: 'post', path: '/projects/{id}/links', tag: 'projects', summary: 'Proje bağlantısı ekle', auth: 'C', body: prj.CreateProjectLinkInput, ok: { 201: prj.ProjectDetail }, errors: [404] })
  add({ method: 'delete', path: '/projects/{id}/links/{linkId}', tag: 'projects', summary: 'Proje bağlantısı sil', auth: 'C', params: z.object({ id: Ulid, linkId: Ulid }), ok: { 204: null }, errors: [404] })
  add({ method: 'get', path: '/projects/meta', tag: 'projects', summary: 'Tüm görünür projelerin durum, etiket, cycle ve modülleri', auth: 'CA', ok: { 200: prj.ProjectsMeta }, description: 'Projeye göre `/projects/{id}/states|labels|cycles|modules` uçlarının tek çağrıda birleşimi; aynı kapsam ve görünürlük kuralları.' })
  add({ method: 'get', path: '/projects/{id}/states', tag: 'projects', summary: 'Durumlar', auth: 'CA', ok: { 200: z.array(prj.IssueState) }, errors: [404] })
  add({ method: 'patch', path: '/projects/{id}/states/{stateId}', tag: 'projects', summary: 'Durum güncelle (WIP sınırı)', auth: 'C', params: z.object({ id: Ulid, stateId: z.string().min(1) }), body: prj.UpdateStateInput, ok: { 200: prj.IssueState }, errors: [403, 404], description: 'Kanban sütununun WIP sınırı; `null` kaldırır. Yalnız CEO.' })
  add({ method: 'get', path: '/projects/{id}/labels', tag: 'projects', summary: 'Etiketler', auth: 'CA', ok: { 200: z.array(prj.Label) }, errors: [404] })
  add({ method: 'get', path: '/projects/{id}/cycles', tag: 'projects', summary: 'Cycle\'lar', auth: 'CA', ok: { 200: z.array(prj.Cycle) }, errors: [404] })
  add({ method: 'get', path: '/projects/{id}/modules', tag: 'projects', summary: 'Modüller', auth: 'CA', ok: { 200: z.array(prj.Module) }, errors: [404] })
  add({ method: 'get', path: '/projects/{id}/phases', tag: 'projects', summary: 'Fazlar', auth: 'CA', ok: { 200: z.array(prj.Phase) }, errors: [404] })
  add({ method: 'post', path: '/labels', tag: 'projects', summary: 'Etiket oluştur', auth: 'CA', body: prj.CreateLabelInput, idempotency: 'required', ok: { 201: prj.Label }, errors: [409] })
  add({ method: 'post', path: '/cycles', tag: 'projects', summary: 'Cycle oluştur', auth: 'CA', body: prj.CreateCycleInput, idempotency: 'required', ok: { 201: prj.Cycle } })
  add({ method: 'post', path: '/modules', tag: 'projects', summary: 'Modül oluştur', auth: 'CA', body: prj.CreateModuleInput, idempotency: 'required', ok: { 201: prj.Module } })
  add({ method: 'patch', path: '/cycles/{id}', tag: 'projects', summary: 'Cycle güncelle', auth: 'CA', ifMatch: true, body: prj.CyclePatch, ok: { 200: prj.Cycle } })
  add({ method: 'patch', path: '/modules/{id}', tag: 'projects', summary: 'Modül güncelle', auth: 'CA', ifMatch: true, body: prj.ModulePatch, ok: { 200: prj.Module } })
  add({ method: 'delete', path: '/cycles/{id}', tag: 'projects', summary: 'Cycle sil', auth: 'C', ifMatch: true, ok: { 204: null }, errors: [403] })
  add({ method: 'delete', path: '/modules/{id}', tag: 'projects', summary: 'Modül sil', auth: 'C', ifMatch: true, ok: { 204: null }, errors: [403] })

  /* ---------- işler ---------- */
  add({ method: 'get', path: '/issues', tag: 'issues', summary: 'İşler', auth: 'CA', query: iss.ListIssuesQuery, ok: { 200: iss.IssuePage }, errors: [400] })
  add({ method: 'post', path: '/issues', tag: 'issues', summary: 'İş oluştur', auth: 'CA', body: iss.CreateIssueInput, idempotency: 'required', ok: { 201: iss.CreateIssueResponse }, errors: [403, 404], description: 'K-3: imzasız spec\'e bağlıysa iş `blocked` doğar; yanıtta `blockedBy`.' })
  add({ method: 'get', path: '/issues/{id}', tag: 'issues', summary: 'İş', auth: 'CA', ok: { 200: iss.Issue }, errors: [404] })
  add({ method: 'patch', path: '/issues/{id}', tag: 'issues', summary: 'İş güncelle', auth: 'CA', ifMatch: true, idempotency: 'optional', body: iss.IssuePatch, ok: { 200: iss.PatchIssueResponse }, errors: [409] })
  add({ method: 'post', path: '/issues/{id}:move', tag: 'issues', summary: 'İşi taşı', auth: 'CA', ifMatch: true, idempotency: 'optional', body: iss.MoveIssueInput, ok: { 200: iss.Issue }, errors: [409] })
  add({ method: 'post', path: '/issues:bulk', tag: 'issues', summary: 'Toplu güncelle', auth: 'CA', idempotency: 'optional', body: iss.BulkIssuesInput, ok: { 200: iss.BulkIssuesResponse } })
  add({ method: 'post', path: '/issues/{id}:archive', tag: 'issues', summary: 'İşi arşivle', auth: 'C', ifMatch: true, ok: { 200: iss.Issue }, errors: [403] })
  add({ method: 'post', path: '/issues/{id}:set-parent', tag: 'issues', summary: 'Üst iş ata', auth: 'CA', ifMatch: true, body: iss.SetParentInput, ok: { 200: iss.Issue }, errors: [409] })
  add({ method: 'post', path: '/issues/{id}/relations', tag: 'issues', summary: 'İlişki ekle', auth: 'CA', body: iss.CreateRelationInput, ok: { 201: iss.IssueRelation }, errors: [409] })
  add({ method: 'delete', path: '/issues/{id}/relations/{targetId}', tag: 'issues', summary: 'İlişki sil', auth: 'CA', params: z.object({ id: Ulid, targetId: Ulid }), ok: { 204: null }, errors: [404] })
  add({ method: 'get', path: '/issues/{id}/activity', tag: 'issues', summary: 'Birleşik etkinlik akışı', auth: 'C', query: iss.ActivityQuery, ok: { 200: iss.ActivityPage }, errors: [404], description: 'Denetim günlüğü + yorumlar, yeniden eskiye: kim (CEO/ajan adı), hangi kanaldan (rest/mcp/job/cli), alan farkları (eski → yeni). İmleç sayfalama.' })
  add({ method: 'post', path: '/issues/{id}/comments', tag: 'issues', summary: 'İşe yorum', auth: 'CA', body: iss.CreateCommentInput, ok: { 201: iss.IssueComment } })

  /* ---------- sorular ve kararlar ---------- */
  add({ method: 'get', path: '/questions', tag: 'questions', summary: 'Sorular', auth: 'CA', query: qst.ListQuestionsQuery, ok: { 200: qst.QuestionPage } })
  add({ method: 'post', path: '/questions', tag: 'questions', summary: 'Soru aç', auth: 'CA', body: qst.CreateQuestionInput, idempotency: 'required', ok: { 201: qst.CreateQuestionResponse } })
  add({ method: 'get', path: '/questions/{id}', tag: 'questions', summary: 'Soru', auth: 'CA', ok: { 200: qst.Question }, errors: [404] })
  add({ method: 'post', path: '/questions/{id}/answer', tag: 'questions', summary: 'Soruyu cevapla', auth: 'C', ifMatch: true, body: qst.AnswerQuestionInput, ok: { 200: qst.Question }, errors: [403, 409] })
  add({ method: 'post', path: '/questions/{id}:clarify', tag: 'questions', summary: 'Netleştirme iste (CEO)', auth: 'C', ifMatch: true, body: qst.RequestClarificationInput, ok: { 200: qst.Question }, errors: [403, 409] })
  add({ method: 'post', path: '/questions/{id}:reply', tag: 'questions', summary: 'Netleştirmeyi yanıtla (ajan)', auth: 'A', body: qst.ReplyToQuestionInput, ok: { 200: qst.Question }, errors: [403, 409] })
  add({ method: 'post', path: '/questions/{id}:answer-typed', tag: 'questions', summary: 'Tipli cevap (çoklu seçim, evet/hayır, sıralama, sayı, tarih, metin)', auth: 'C', ifMatch: true, body: qx.TypedAnswerInput, ok: { 200: qst.Question }, errors: [403, 409, 422] })
  add({ method: 'put', path: '/questions/{id}/draft', tag: 'questions', summary: 'Yarım cevabı taslak olarak kaydet (CEO)', auth: 'C', body: qx.SaveDraftInput, ok: { 200: qst.Question }, errors: [403, 409, 422] })
  add({ method: 'post', path: '/questions/{id}/changes', tag: 'questions', summary: 'Cevaptan doğan değişikliği bildir ("cevabınla değiştirdim", ajan)', auth: 'A', body: qx.ReportChangeInput, idempotency: 'optional', ok: { 201: qx.ChangeReport }, errors: [403, 409, 422] })
  add({ method: 'post', path: '/questions/{id}:withdraw', tag: 'questions', summary: 'Soruyu geri çek', auth: 'CA', ifMatch: true, body: qst.WithdrawQuestionInput, ok: { 200: qst.Question }, errors: [403, 409] })
  add({ method: 'post', path: '/questions/{id}:to-decision', tag: 'questions', summary: 'Sorudan karar', auth: 'C', ifMatch: true, ok: { 201: qst.Decision }, errors: [403, 409] })
  add({ method: 'get', path: '/answers', tag: 'questions', summary: 'Cevaplar (imleçli)', auth: 'A', query: qst.AnswersQuery, ok: { 200: qst.AnswersResponse } })
  add({ method: 'post', path: '/answers:ack', tag: 'questions', summary: 'Cevap imlecini ilerlet', auth: 'A', body: qst.AckAnswersInput, ok: { 200: qst.AckAnswersResponse } })
  add({ method: 'get', path: '/decisions', tag: 'decisions', summary: 'Kararlar', auth: 'CA', query: qst.ListDecisionsQuery, ok: { 200: qst.DecisionPage } })
  add({ method: 'get', path: '/decisions/{id}', tag: 'decisions', summary: 'Karar', auth: 'CA', ok: { 200: qst.Decision }, errors: [404] })
  add({ method: 'post', path: '/decisions/{id}:accept', tag: 'decisions', summary: 'Kararı kabul et', auth: 'CW', ifMatch: true, body: qst.AcceptDecisionInput, ok: { 200: qst.Decision }, errors: [403, 409] })
  add({ method: 'post', path: '/decisions/{id}:supersede', tag: 'decisions', summary: 'Kararın yerini al', auth: 'CW', ifMatch: true, body: qst.SupersedeDecisionInput, ok: { 201: qst.Decision }, errors: [403, 409] })
  add({ method: 'post', path: '/decisions/{id}:create-spec', tag: 'decisions', summary: 'Karardan spec', auth: 'CA', body: qst.CreateSpecFromDecisionInput, idempotency: 'required', ok: { 201: spc.Spec }, errors: [409] })
  for (const kind of qst.CommentableType.options) {
    add({ method: 'post', path: `/${kind}/{id}/comments`, tag: kind, summary: `Yorum (${kind})`, auth: 'CA', body: iss.CreateCommentInput, ok: { 201: qst.Comment }, errors: [404] })
  }

  /* ---------- spec, kapı, imza ---------- */
  add({ method: 'get', path: '/specs', tag: 'specs', summary: 'Spec\'ler', auth: 'CA', query: spc.ListSpecsQuery, ok: { 200: spc.SpecPage } })
  add({ method: 'get', path: '/specs/{id}', tag: 'specs', summary: 'Spec', auth: 'CA', ok: { 200: spc.Spec }, errors: [404] })
  add({ method: 'get', path: '/specs/{id}/versions', tag: 'specs', summary: 'Sürümler', auth: 'CA', ok: { 200: spc.SpecVersionList }, errors: [404] })
  add({ method: 'get', path: '/specs/{id}/versions/{n}', tag: 'specs', summary: 'Sürüm', auth: 'CA', params: z.object({ id: Ulid, n: z.coerce.number().int().min(1) }), ok: { 200: spc.SpecVersion }, errors: [404] })
  add({ method: 'post', path: '/specs/{id}/versions', tag: 'specs', summary: 'Spec revize et', auth: 'CA', ifMatch: true, body: spc.ReviseSpecInput, ok: { 201: spc.ReviseSpecResponse }, errors: [409] })
  add({ method: 'put', path: '/specs/{id}/versions/{n}/gates/{gate}', tag: 'specs', summary: 'Kapı sonucu yaz', auth: 'CA', params: spc.GateParam, body: spc.GateResultInput, ok: { 200: spc.GateResultResponse }, errors: [403, 409] })
  add({ method: 'post', path: '/specs/{id}/sign', tag: 'specs', summary: 'Spec imzala', auth: 'CW', ifMatch: true, body: spc.SignSpecInput, ok: { 200: spc.SignSpecResponse }, errors: [403, 409] })
  add({ method: 'post', path: '/specs/{id}:request-change', tag: 'specs', summary: 'Değişiklik iste', auth: 'C', ifMatch: true, body: spc.RequestChangeInput, ok: { 200: spc.Spec }, errors: [403, 409] })
  add({ method: 'post', path: '/specs/{id}:reject', tag: 'specs', summary: 'Spec\'i kalıcı reddet', auth: 'C', ifMatch: true, body: spc.RejectSpecInput, ok: { 200: spc.Spec }, errors: [403, 409] })
  add({ method: 'get', path: '/specs/{id}/signatures', tag: 'specs', summary: 'İmza geçmişi', auth: 'C', ok: { 200: z.array(spc.SignatureHistoryItem) } })

  /* ---------- onay, beklenen, bildirim, denetim ---------- */
  add({ method: 'get', path: '/approvals', tag: 'approvals', summary: 'Onaylar', auth: 'CA', query: apr.ListApprovalsQuery, ok: { 200: apr.ApprovalPage } })
  add({ method: 'get', path: '/approvals/{id}', tag: 'approvals', summary: 'Onay', auth: 'CA', ok: { 200: apr.Approval }, errors: [404] })
  add({ method: 'post', path: '/approvals', tag: 'approvals', summary: 'Zarf onayı iste', auth: 'CA', body: apr.CreateApprovalInput, idempotency: 'required', ok: { 201: apr.Approval } })
  add({ method: 'post', path: '/approvals/{id}/decide', tag: 'approvals', summary: 'Onayı karara bağla', auth: 'CW', ifMatch: true, body: apr.DecideApprovalInput, ok: { 200: apr.Approval }, errors: [403, 409] })
  add({ method: 'get', path: '/expectations', tag: 'expectations', summary: 'Beklenenler', auth: 'CA', query: apr.ListExpectationsQuery, ok: { 200: apr.ExpectationPage } })
  add({ method: 'get', path: '/expectations/{id}', tag: 'expectations', summary: 'Beklenen', auth: 'CA', ok: { 200: apr.Expectation }, errors: [404] })
  add({ method: 'post', path: '/expectations', tag: 'expectations', summary: 'Beklenen aç', auth: 'CA', body: apr.CreateExpectationInput, idempotency: 'required', ok: { 201: apr.CreateExpectationResponse } })
  add({ method: 'post', path: '/expectations/{id}:complete', tag: 'expectations', summary: 'Beklenen tamam', auth: 'C', ifMatch: true, body: apr.CompleteExpectationInput, ok: { 200: apr.Expectation }, errors: [403, 409] })
  add({ method: 'get', path: '/notifications', tag: 'notifications', summary: 'Bildirimler', auth: 'CA', query: apr.ListNotificationsQuery, ok: { 200: apr.NotificationPage } })
  add({ method: 'post', path: '/notifications:mark-read', tag: 'notifications', summary: 'Okundu işaretle', auth: 'C', body: apr.MarkReadInput, ok: { 200: apr.MarkReadResponse } })
  add({ method: 'get', path: '/notification-prefs', tag: 'notifications', summary: 'Bildirim tercihleri', auth: 'C', ok: { 200: npf.NotifyPrefs }, description: 'Kanal başına rozet/SSE/tarayıcı anahtarı, sessiz saatler (varsayılan Europe/Istanbul), acil onay istisnası, proje susturma.' })
  add({ method: 'get', path: '/notification-external', tag: 'notifications', summary: 'Dış bildirim durumu (e-posta, ntfy)', auth: 'C', ok: { 200: npf.ExternalNotifyStatus }, description: 'Yapılandırma bayrakları ve son teslimler; sır ve tam adres dönmez. Yapılandırılmamışsa her iki kanal configured=false.' })
  add({ method: 'post', path: '/notification-external/test', tag: 'notifications', summary: 'Dış bildirim test gönder', auth: 'C', ok: { 200: npf.ExternalNotifyTestResult }, errors: [409, 429], description: 'Yalnız yapılandırılmış kanallara minimal bir test iletisi; dakikada en fazla bir. Denetlenir.' })
  add({ method: 'put', path: '/notification-prefs', tag: 'notifications', summary: 'Bildirim tercihlerini kaydet', auth: 'C', body: npf.NotifyPrefs, ok: { 200: npf.NotifyPrefs }, errors: [400] })
  add({ method: 'get', path: '/dashboard/summary', tag: 'dashboard', summary: 'Pano özeti: sayaçlar (SQL COUNT), eski-önce karar kuyruğu, proje satırı istatistikleri, son teslimler', auth: 'C', query: dsh.DashboardSummaryQuery, ok: { 200: dsh.DashboardSummary }, description: 'Pano ilk yüklemesi tek istek. Kuyruk her türden en eski ' + dsh.DASHBOARD_QUEUE_LIMIT + ' açık kayıt; toplamlar `counts`.' })
  /* ---------- WP-18: özet sayfaları (SQL toplamları; tüm kayıtlar çekilmez) ---------- */
  add({ method: 'get', path: '/projects/summary', tag: 'summary', summary: 'Proje kartı sayaçları (aktif faz, açık iş/soru, imza/onay, risk)', auth: 'C', query: sum.SummaryQuery, ok: { 200: sum.ProjectsSummary } })
  add({ method: 'get', path: '/projects/{id}/overview', tag: 'summary', summary: 'Proje özeti: faz ilerlemesi, iş grupları, aktif cycle, neden zinciri sayıları', auth: 'C', params: z.object({ id: z.string().min(1) }), ok: { 200: sum.ProjectOverview }, errors: [404] })
  add({ method: 'get', path: '/cycles/summary', tag: 'summary', summary: 'Cycle başına iş sayıları ve durum grubu dağılımı', auth: 'C', query: sum.SummaryQuery, ok: { 200: sum.CyclesSummary } })
  add({ method: 'get', path: '/modules/summary', tag: 'summary', summary: 'Modül başına iş sayıları ve durum grubu dağılımı', auth: 'C', query: sum.SummaryQuery, ok: { 200: sum.ModulesSummary } })
  add({ method: 'get', path: '/plan/summary', tag: 'summary', summary: 'Plan: faz (modül) ve cycle satırları iş sayılarıyla', auth: 'C', query: sum.SummaryQuery, ok: { 200: sum.PlanSummary } })
  add({ method: 'get', path: '/questions/{id}/neighbors', tag: 'summary', summary: 'Sorunun listedeki önceki/sonraki komşusu (liste süzgeci ve sıralamasıyla)', auth: 'C', params: z.object({ id: z.string().min(1) }), query: sum.QuestionNeighborsQuery, ok: { 200: sum.Neighbors } })
  add({ method: 'get', path: '/decisions/{id}/neighbors', tag: 'summary', summary: 'Kararın listedeki önceki/sonraki komşusu', auth: 'C', params: z.object({ id: z.string().min(1) }), query: sum.DecisionNeighborsQuery, ok: { 200: sum.Neighbors } })
  add({ method: 'get', path: '/refs', tag: 'summary', summary: 'Kayıt bağlarını (kimlik ya da anahtar) ad, tür ve projeye çöz', auth: 'C', query: sum.RefsQuery, ok: { 200: sum.RefsResolved }, description: 'En çok 100 kimlik. Görünürlük sunucuda uygulanır; görünmeyen bağ yanıtta yoktur.' })
  add({ method: 'get', path: '/deliveries/{id}/context', tag: 'summary', summary: 'Teslim ayrıntısı: bağlı işler, sürüm notu için isterler, kanıt ekleri', auth: 'C', params: z.object({ id: z.string().min(1) }), ok: { 200: sum.DeliveryContext }, errors: [404] })
  /* ---------- WP-15: kayıtlı görünümler (yalnız CEO) ---------- */
  add({ method: 'get', path: '/views', tag: 'views', summary: 'Kayıtlı görünümler', auth: 'C', query: vws.ListSavedViewsQuery, ok: { 200: vws.SavedViewPage } })
  add({ method: 'post', path: '/views', tag: 'views', summary: 'Görünüm kaydet', auth: 'C', body: vws.SavedViewInput, idempotency: 'required', ok: { 201: vws.SavedView }, errors: [422] })
  add({ method: 'get', path: '/ui-prefs', tag: 'views', summary: 'Arayüz tercihleri', auth: 'C', ok: { 200: vws.UiPrefs }, description: 'İşler\'de son seçilen görünüm gibi CEO tercihleri.' })
  add({ method: 'put', path: '/ui-prefs/{key}', tag: 'views', summary: 'Arayüz tercihini kaydet', auth: 'C', params: z.object({ key: vws.UiPrefKey }), body: vws.UiPrefInput, ok: { 200: vws.UiPrefs }, errors: [422] })
  add({ method: 'delete', path: '/views/{id}', tag: 'views', summary: 'Kayıtlı görünümü sil', auth: 'C', ok: { 204: null }, errors: [404] })
  add({ method: 'get', path: '/counters', tag: 'notifications', summary: 'Sayaçlar', auth: 'C', query: apr.CountersQuery, ok: { 200: apr.Counters } })
  add({ method: 'get', path: '/audit', tag: 'audit', summary: 'Denetim kayıtları', auth: 'CA', query: apr.ListAuditQuery, ok: { 200: apr.AuditPage } })
  add({ method: 'get', path: '/audit/facets', tag: 'audit', summary: 'Denetim süzgeç seçenekleri (aktörler, eylemler)', auth: 'CA', ok: { 200: apr.AuditFacets } })
  add({ method: 'get', path: '/audit/verify', tag: 'audit', summary: 'Denetim zincirini doğrula', auth: 'C', ok: { 200: apr.AuditVerify }, errors: [503], description: 'Tam zincir + çapa işçi iş parçacığında doğrulanır; eşzamanlı çağrılar tek çalışmaya katılır. İşçi yok/başarısızsa 503 (asla sahte ok:true).' })
  add({ method: 'get', path: '/records/{type}/{id}/chain', tag: 'records', summary: 'Neden zinciri', auth: 'CA', params: z.object({ type: z.string().min(1).max(32), id: Ulid }), ok: { 200: apr.Chain }, errors: [404] })
  /* ---------- WP-3: planlama kayıtları ---------- */
  const planRoutes = [
    ['phases', 'Faz', pln.ListPhasesQuery, pln.PhasePage, prj.Phase, pln.CreatePhaseInput, pln.PhasePatch],
    ['work-packages', 'İş paketi', pln.ListWorkPackagesQuery, pln.WorkPackagePage, pln.WorkPackage, pln.CreateWorkPackageInput, pln.WorkPackagePatch],
    ['goals', 'Amaç', apr.ListByProjectQuery, pln.GoalPage, apr.Goal, pln.CreateGoalInput, pln.GoalPatch],
    ['requirements', 'İster', pln.ListRequirementsQuery, pln.RequirementPage, apr.Requirement, pln.CreateRequirementInput, pln.RequirementPatch],
    ['risks', 'Risk', pln.ListRisksQuery, pln.RiskPage, apr.Risk, pln.CreateRiskInput, pln.RiskPatch],
    ['deliveries', 'Teslim', pln.ListDeliveriesQuery, pln.DeliveryPage, pln.DeliveryView, pln.CreateDeliveryInput, pln.DeliveryPatch],
  ] as const
  for (const [res, label, listQ, page, one, create, patch] of planRoutes) {
    add({ method: 'get', path: `/${res}`, tag: res, summary: `${label} listesi`, auth: 'CA', query: listQ, ok: { 200: page }, errors: [400], description: 'Proje filtresi (`project`), durum (`f.status`), tarih aralığı (`from`/`to`) ve `sort` desteklenir; müşteri görünümünde yalnız müşteriye açık kayıtlar.' })
    add({ method: 'get', path: `/${res}/{id}`, tag: res, summary: label, auth: 'CA', params: z.object({ id: z.string().min(1).max(64) }), ok: { 200: one }, errors: [404], description: '`id` ULID ya da anahtar. ETag döner.' })
    add({ method: 'post', path: `/${res}`, tag: res, summary: `${label} oluştur`, auth: 'CA', body: create, idempotency: 'required', ok: { 201: one }, errors: [403, 404, 409, 422], description: 'Faz, iş paketi ve amaç yalnız CEO; ister, risk ve teslim ajan da açabilir (görünürlük her zaman internal).' })
    add({ method: 'patch', path: `/${res}/{id}`, tag: res, summary: `${label} güncelle`, auth: 'C', params: z.object({ id: z.string().min(1).max(64) }), ifMatch: true, body: patch, ok: { 200: one }, errors: [403, 404, 409, 412, 422] })
  }
  add({ method: 'get', path: '/reports', tag: 'reports', summary: 'Rapor listesi', auth: 'CA', query: pln.ListReportsQuery, ok: { 200: pln.ReportPage }, errors: [400] })
  add({ method: 'get', path: '/reports/{id}', tag: 'reports', summary: 'Rapor', auth: 'CA', params: z.object({ id: z.string().min(1).max(64) }), ok: { 200: apr.Report }, errors: [404] })
  add({ method: 'post', path: '/reports', tag: 'reports', summary: 'Rapor yaz', auth: 'CA', body: pln.CreateReportInput, idempotency: 'required', ok: { 201: apr.Report }, errors: [403, 404, 422], description: 'Ajan rapor yazar (internal, okunmadı); CEO okuyunca işaretler.' })
  add({ method: 'post', path: '/reports/{id}:mark-read', tag: 'reports', summary: 'Okundu işaretle', auth: 'C', params: z.object({ id: z.string().min(1).max(64) }), ifMatch: true, ok: { 200: apr.Report }, errors: [404] })

  /* ---------- B4: git bağlantısı ve güncelleme durumu (spec-0004) ---------- */
  add({ method: 'get', path: '/projects/{id}/git', tag: 'git', summary: 'Git bağlantısı', auth: 'CA', ok: { 200: git.GitConnection }, errors: [404] })
  add({ method: 'put', path: '/projects/{id}/git', tag: 'git', summary: 'Git bağlantısı kur/güncelle', auth: 'C', body: git.ConnectGitInput, ok: { 200: git.GitConnection }, errors: [403, 422], description: 'Yalnız CEO. `webhook` kipinde gizli anahtar yalnız bu yanıtta döner.' })
  add({ method: 'delete', path: '/projects/{id}/git', tag: 'git', summary: 'Git bağlantısını kaldır', auth: 'C', ok: { 204: null }, errors: [403, 404] })
  add({ method: 'post', path: '/projects/{id}/git/sync', tag: 'git', summary: 'Klonu şimdi eşitle', auth: 'C', ok: { 200: git.GitSyncResult }, errors: [404, 409] })
  add({ method: 'get', path: '/projects/{id}/git/commits', tag: 'git', summary: "Commit'ler", auth: 'CA', query: git.ListGitCommitsQuery, ok: { 200: z.strictObject({ items: z.array(git.GitCommit) }) }, errors: [404] })
  add({ method: 'get', path: '/projects/{id}/git/branches', tag: 'git', summary: 'Dallar', auth: 'CA', ok: { 200: z.strictObject({ items: z.array(git.GitBranch) }) }, errors: [404] })
  add({ method: 'get', path: '/projects/{id}/git/specs', tag: 'git', summary: 'Depo spec listesi (salt okunur)', auth: 'CA', ok: { 200: git.RepoSpecList }, errors: [403, 404, 409, 502], description: '502 `git_read_failed`: klon okunamadı (yol değişmiş, `.git` dizin değil). Varsayılan dalın `specs/` dosyaları ve `approvals/` imza kayıtları, yalnız git nesnelerinden. İmza durumu TabTab tarafından doğrulanmaz. Müşteri görünümünde 404.' })
  add({ method: 'get', path: '/projects/{id}/git/specs/file', tag: 'git', summary: 'Depo spec dosyası (salt okunur)', auth: 'CA', query: git.RepoSpecFileQuery, ok: { 200: git.RepoSpecFile }, errors: [403, 404, 409, 422, 502], description: '502 `git_read_failed`: klon okunamadı.' })
  add({ method: 'get', path: '/projects/{id}/git/pulls', tag: 'git', summary: "Pull request'ler", auth: 'CA', ok: { 200: z.strictObject({ items: z.array(git.GitPull) }) }, errors: [404] })
  add({ method: 'get', path: '/projects/{id}/git/actions', tag: 'git', summary: 'Git eylemleri ve onay durumları', auth: 'CA', ok: { 200: z.strictObject({ items: z.array(git.GitAction) }) }, errors: [404] })
  add({ method: 'post', path: '/projects/{id}/git/actions', tag: 'git', summary: 'Git eylemi iste (onay açar)', auth: 'CA', body: git.RequestGitActionInput, idempotency: 'required', ok: { 201: git.GitActionCreated }, errors: [404, 409], description: 'Eylemi YÜRÜTMEZ: zarf onayı açar. CEO oturumuyla (politika `webauthn` ise passkey ile) onaylayınca yürür.' })
  add({ method: 'post', path: '/projects/{id}/git/webhook', tag: 'git', summary: 'Git webhook (yalnız yerel kaynak)', auth: 'none', body: git.GitWebhookPayload, ok: { 204: null }, errors: [401, 403], description: '`x-tabtab-signature: sha256=<hmac>` ve izinli kaynak adresi gerekir.' })
  /* ---------- WP-14: onay politikaları (CEO yönetir, ajan yalnız okur) ---------- */
  add({ method: 'get', path: '/approval-policies', tag: 'approvals', summary: 'Onay politikaları (etkin kipler)', auth: 'CA', query: pol.ListApprovalPoliciesQuery, ok: { 200: pol.ApprovalPolicyList }, errors: [404], description: '`project` verilirse o projenin etkin kipleri (geçersiz kılma > genel > varsayılan). Alt sınırı sabit türler `immutable` işaretlidir.' })
  add({ method: 'put', path: '/approval-policies/{kind}', tag: 'approvals', summary: 'Onay politikasını değiştir', auth: 'CW', params: z.strictObject({ kind: pol.PolicyKind }), body: pol.SetApprovalPolicyInput, ok: { 200: pol.ApprovalPolicyList }, errors: [403, 404, 422], description: 'Yalnız CEO (oturum yeter; passkey isteğe bağlı: `/sign/options` subjectType `policy`). Ajan 403. Alt sınırın altına inen kip 422 `validation_failed` (`mode: below_floor`). Denetlenir ve çapalanır.' })
  add({ method: 'get', path: '/system/update', tag: 'system', summary: 'Güncelleme durumu', auth: 'C', ok: { 200: upd.UpdateStatus } })
  /* ---------- sohbet, gerçek zamanlı, zamanlanmış işler (spec-0002) ---------- */
  add({ method: 'get', path: '/chat/channels', tag: 'chat', summary: 'Sohbet kanalları', auth: 'CA', ok: { 200: cx.ChatChannelListX }, description: 'Proje kanalları + CEO↔ajan DM + genel (projesiz) kanal. Müşteri görünümünde 404.' })
  add({ method: 'get', path: '/chat/channels/{id}/messages', tag: 'chat', summary: 'Mesajlar', auth: 'CA', query: cht.ListMessagesQuery, ok: { 200: cx.ChatMessagePageX }, errors: [404], description: 'Eskiden yeniye; `before` imleciyle eskiye sayfalama. Her mesaj iç bağlantı önizlemesi, ek ve üretilen kayıtlarla gelir.' })
  add({ method: 'post', path: '/chat/channels/{id}/messages', tag: 'chat', summary: 'Mesaj gönder', auth: 'CA', body: cx.SendMessageInputX, idempotency: 'required', ok: { 201: cx.ChatMessageX }, errors: [403, 404, 422], description: 'Metin sunucuda arındırılır (K-41). Ekler önce POST /files ile yüklenir (tür ve boyut dosya deposunda denetlenir).' })
  add({ method: 'post', path: '/chat/messages/{id}:convert', tag: 'chat', summary: 'Mesajdan kayıt üret', auth: 'CA', body: cx.ConvertMessageInput, idempotency: 'required', ok: { 201: cx.ConvertMessageResponse }, errors: [403, 404, 422], description: 'Soru, beklenen, onay isteği, iş ya da belge açar; mesaja geri bağlanır ve denetlenir. Hedef türün yetkisi çağıran için ayrıca denetlenir.' })
  add({ method: 'post', path: '/chat/channels/{id}:read', tag: 'chat', summary: 'Okundu işaretle', auth: 'C', body: cht.ChannelReadInput, ok: { 200: cht.ChannelReadResponse }, errors: [404] })
  add({ method: 'post', path: '/chat/record-channels', tag: 'chat', summary: 'Kayıt sohbeti al ya da oluştur', auth: 'CA', body: crc.RecordChannelInput, ok: { 200: cx.ChatChannelX }, errors: [403, 404, 422], description: 'Kayıt (iş, soru, spec, diyagram, onay, belge, ister) başına tek sohbet kanalı; yoksa oluşturulur (idempotent). Kayıt kapsam dışıysa 404; müşteri görünümünde 404.' })
  add({ method: 'get', path: '/chat/unread', tag: 'chat', summary: 'Okunmamış sayıları', auth: 'C', ok: { 200: cht.ChatUnread } })
  add({ method: 'get', path: '/events', tag: 'events', summary: 'Olay akışı (SSE)', auth: 'C', ok: { 200: z.string() }, errors: [403], description: 'text/event-stream. `Last-Event-ID` ile yeniden oynatma; ajan token\'ı 403. Olay türleri: counter, notification, message, record.changed, maintenance; ayrıca ready ve reset.' })
  add({ method: 'get', path: '/agent-work/desk', tag: 'agent-work', summary: 'Ajan masası: durum, alınan iş, bekleyen, son etkinlik, token', auth: 'C', ok: { 200: awk.AgentDesk } })
  add({ method: 'get', path: '/agent-work/claims', tag: 'agent-work', summary: 'Etkin iş kilitleri', auth: 'C', ok: { 200: awk.IssueClaimList } })
  add({ method: 'post', path: '/agent-work/claims/{id}:release', tag: 'agent-work', summary: 'Kilidi zorla bırak (CEO)', auth: 'C', params: z.object({ id: Ulid }), body: awk.ForceReleaseRequest, ok: { 204: null }, errors: [404, 409] })
  add({ method: 'get', path: '/agent-work/settings', tag: 'agent-work', summary: 'İş alımı ayarları', auth: 'C', ok: { 200: awk.AgentWorkSettings } })
  add({ method: 'patch', path: '/agent-work/settings', tag: 'agent-work', summary: 'İş alımı ayarlarını güncelle', auth: 'C', body: awk.AgentWorkSettingsPatch, ok: { 200: awk.AgentWorkSettings } })
  /* ---------- Runner (spec-0007) ---------- */
  add({ method: 'get', path: '/agent/inbox', tag: 'runner', summary: 'Ajan gelen kutusu (long-poll): yalnız bu ajanın yapılabilir olayları', auth: 'A', query: rnr.RunnerInboxQuery, ok: { 200: rnr.RunnerInbox }, errors: [403], description: '`wait` en çok 60 sn bekler; kill switch kapalıysa ya da proje listede değilse olay dönmez. Okuma ve "Yaptım" gibi eyleme dönüşmeyen olaylar süzülür.' })
  add({ method: 'post', path: '/agent/runner-runs', tag: 'runner', summary: 'Runner çalışma ölçümü (token kullanımı)', auth: 'A', body: rnr.RunnerRunInput, ok: { 201: rnr.RunnerRun }, errors: [403] })
  add({ method: 'post', path: '/agent/runner-runs/start', tag: 'runner', summary: 'Çalışma başladı bildirimi (sohbet kutusunda "yazıyor" göstergesi)', auth: 'A', body: rnr.RunnerStartInput, ok: { 204: z.null() }, errors: [403, 404] })
  add({ method: 'get', path: '/runner/settings', tag: 'runner', summary: 'Runner ayarları', auth: 'C', ok: { 200: rnr.RunnerSettings } })
  add({ method: 'patch', path: '/runner/settings', tag: 'runner', summary: 'Runner ayarlarını güncelle (denetlenir)', auth: 'C', body: rnr.RunnerSettingsPatch, ok: { 200: rnr.RunnerSettings } })
  add({ method: 'get', path: '/runner/metrics', tag: 'runner', summary: 'Runner token metrikleri ve elle temel ölçümle karşılaştırma', auth: 'C', query: rnr.RunnerMetricsQuery, ok: { 200: rnr.RunnerMetrics } })
  add({ method: 'post', path: '/runner/baseline', tag: 'runner', summary: 'Elle oturum token kullanımı kaydet', auth: 'C', body: rnr.BaselineInput, ok: { 201: rnr.BaselineEntry } })
  /* ---------- WP-8: müşteri planı / teknik plan, müşteri özeti, dışa aktarma ---------- */
  add({ method: 'get', path: '/projects/{id}/plans', tag: 'plans', summary: 'Plan belgeleri ve müşteri planı kalemleri', auth: 'CA', ok: { 200: pln8.PlanSet }, errors: [404], description: '`{id}`: proje kimliği ya da kodu. Müşteri görünümünde teknik plan yok ve bağlar yalnız müşteriye açık hedefleri gösterir.' })
  add({ method: 'post', path: '/projects/{id}/plans:ensure', tag: 'plans', summary: 'İki plan belgesini aç (yoksa)', auth: 'C', idempotency: 'optional', ok: { 200: pln8.PlanSet }, errors: [404, 422], description: 'Müşteri planı (müşteriye açık) ve teknik plan (internal) belgelerini şablondan açar; varsa dokunmaz. Teknik plan müşteri planına [[bağ]] ile bağlanır.' })
  add({ method: 'post', path: '/projects/{id}/plans/items', tag: 'plans', summary: 'Müşteri planı kalemi ekle', auth: 'C', body: pln8.CreatePlanItemInput, idempotency: 'optional', ok: { 201: pln8.PlanItem }, errors: [404, 422] })
  add({ method: 'patch', path: '/plans/items/{id}', tag: 'plans', summary: 'Kalemi güncelle (başlık, ayrıntı, sıra, bağlar)', auth: 'C', body: pln8.PlanItemPatch, idempotency: 'optional', ok: { 200: pln8.PlanItem }, errors: [404, 422] })
  add({ method: 'delete', path: '/plans/items/{id}', tag: 'plans', summary: 'Kalemi sil', auth: 'C', idempotency: 'optional', ok: { 204: null }, errors: [404] })
  add({ method: 'get', path: '/projects/{id}/plans/customer-summary', tag: 'plans', summary: 'Müşteri özeti (müşteri kapsamıyla derlenir)', auth: 'CA', ok: { 200: pln8.CustomerSummary }, errors: [404, 409], description: 'Amaç, ister, faz ilerlemesi, teslim, karar (neden metniyle), risk ve müşteri planı kalemleri; YALNIZ müşteriye açık kayıtlar (çağıran CEO olsa da). Proje müşteriye açık değilse 409.' })
  add({ method: 'get', path: '/projects/{id}/plans/customer-export', tag: 'plans', summary: 'Müşteri planını statik HTML olarak dışa aktar', auth: 'CA', query: pln8.CustomerExportQuery, ok: { 200: z.string() }, errors: [404, 409, 422], description: 'text/html: betiksiz, kendi içinde yeterli, CSP ile kilitli; içerik müşteri özetiyle aynıdır (iç kayıt yok). `download=1` dosya olarak indirir. PDF: sunucu tarafı üretim yok; sayfa baskı için biçimlenmiştir (tarayıcıdan Yazdır → PDF olarak kaydet).' })
  add({ method: 'get', path: '/schedules', tag: 'schedules', summary: 'Zamanlanmış ajan işleri', auth: 'CA', ok: { 200: cht.ScheduleList } })
  add({ method: 'post', path: '/schedules', tag: 'schedules', summary: 'Zamanlanmış iş oluştur', auth: 'C', body: cht.CreateScheduleInput, idempotency: 'optional', ok: { 201: cht.Schedule }, errors: [404] })
  add({ method: 'patch', path: '/schedules/{id}', tag: 'schedules', summary: 'Zamanlanmış iş güncelle', auth: 'C', ifMatch: true, body: cht.SchedulePatch, ok: { 200: cht.Schedule }, errors: [404] })
  add({ method: 'delete', path: '/schedules/{id}', tag: 'schedules', summary: 'Zamanlanmış iş sil', auth: 'C', ifMatch: true, ok: { 204: null }, errors: [404] })
  /* ---------- B3: belgeler, diyagramlar, dosyalar, arama (spec-0003 §5) ---------- */
  const docRoutes = [
    ['documents', 'Belge', doc.ListDocumentsQuery, doc.DocumentPage, doc.Document, doc.CreateDocumentInput, doc.DocumentPatch, doc.DocumentVersionList, doc.DocumentVersion, doc.DocumentDiff, doc.CreateProposalInput],
    ['diagrams', 'Diyagram', dgm.ListDiagramsQuery, dgm.DiagramPage, dgm.Diagram, dgm.CreateDiagramInput, dgm.DiagramPatch, dgm.DiagramVersionList, dgm.DiagramVersion, dgm.DiagramDiff, dgm.CreateDiagramProposalInput],
  ] as const
  const vParams = z.object({ id: Ulid, n: z.coerce.number().int().min(1) })
  const pParams = z.object({ id: Ulid, pid: Ulid })
  for (const [res, label, listQ, page, one, create, patch, versions, version, diff, propose] of docRoutes) {
    add({ method: 'get', path: `/${res}`, tag: res, summary: `${label} listesi`, auth: 'CA', query: listQ, ok: { 200: page }, errors: [400] })
    add({ method: 'post', path: `/${res}`, tag: res, summary: `${label} oluştur`, auth: 'CA', body: create, idempotency: 'required', ok: { 201: one }, errors: [403, 404], description: 'Ajan yeni kayıt açabilir (her zaman internal); var olanı yalnız öneri ile değiştirir.' })
    add({ method: 'get', path: `/${res}/{id}`, tag: res, summary: label, auth: 'CA', ok: { 200: one }, errors: [404] })
    add({ method: 'patch', path: `/${res}/{id}`, tag: res, summary: `${label} güncelle (yeni sürüm)`, auth: 'C', ifMatch: true, body: patch, ok: { 200: one }, errors: [403, 404, 409] })
    add({ method: 'get', path: `/${res}/{id}/versions`, tag: res, summary: `${label} sürümleri`, auth: 'CA', ok: { 200: versions }, errors: [404] })
    add({ method: 'get', path: `/${res}/{id}/versions/{n}`, tag: res, summary: `${label} sürümü`, auth: 'CA', params: vParams, ok: { 200: version }, errors: [404] })
    add({ method: 'get', path: `/${res}/{id}/diff`, tag: res, summary: `İki sürüm arası fark`, auth: 'CA', query: doc.DiffQuery, ok: { 200: diff }, errors: [404] })
    add({ method: 'get', path: `/${res}/{id}/proposals`, tag: res, summary: 'Öneriler', auth: 'CA', ok: { 200: doc.ProposalList }, errors: [404] })
    add({ method: 'post', path: `/${res}/{id}/proposals`, tag: res, summary: 'Değişiklik öner', auth: 'CA', body: propose, idempotency: 'optional', ok: { 201: doc.Proposal }, errors: [403, 404] })
    add({ method: 'post', path: `/${res}/{id}/proposals/{pid}:accept`, tag: res, summary: 'Öneriyi kabul et (CEO)', auth: 'C', params: pParams, ifMatch: true, body: doc.DecideProposalInput, ok: { 200: one }, errors: [403, 404, 409] })
    add({ method: 'post', path: `/${res}/{id}/proposals/{pid}:reject`, tag: res, summary: 'Öneriyi reddet (CEO)', auth: 'C', params: pParams, body: doc.DecideProposalInput, ok: { 200: doc.Proposal }, errors: [403, 404, 409] })
  }
  add({ method: 'post', path: '/documents:sync', tag: 'documents', summary: 'Repo senkronu (idempotent)', auth: 'C', body: doc.SyncDocumentsInput, ok: { 200: doc.SyncDocumentsResponse }, errors: [404], description: 'Aynı sourceSha ikinci kez gelirse yeni sürüm yok; CEO düzeltmesi ezilmez (conflict + öneri).' })
  add({ method: 'get', path: '/documents/{id}/comments', tag: 'documents', summary: 'Belge yorumları', auth: 'CA', ok: { 200: doc.DocumentCommentList }, errors: [404] })
  add({ method: 'post', path: '/documents/{id}/comments', tag: 'documents', summary: 'Belgeye yorum', auth: 'CA', body: doc.CreateDocumentCommentInput, ok: { 201: doc.DocumentComment }, errors: [404] })
  add({ method: 'get', path: '/document-templates', tag: 'documents', summary: 'Belge şablonları', auth: 'CA', ok: { 200: dx.DocTemplateList } })
  add({ method: 'get', path: '/documents/{id}/links', tag: 'documents', summary: 'Belgenin [[bağ]] hedefleri (görünür, çözülenler; anahtar önce, başlık yalnız kendi projesinde)', auth: 'CA', ok: { 200: dx.DocLinkList }, errors: [404] })
  add({ method: 'get', path: '/documents/{id}/backlinks', tag: 'documents', summary: 'Geri bağlantılar (bu belgeye [[bağ]] veren belgeler)', auth: 'CA', ok: { 200: dx.BacklinkList }, errors: [404] })
  add({ method: 'post', path: '/render/dot', tag: 'documents', summary: 'Graphviz dot kaynağını SVG\'ye çevir', auth: 'CA', body: dx.RenderDotInput, ok: { 200: dx.RenderDotResponse }, errors: [422], description: 'Sunucuda çizilir ve SVG süzülür (betik/dış kaynak yok). Kaynak en çok 8000 karakter.' })
  add({ method: 'get', path: '/diagram-templates', tag: 'diagrams', summary: 'Diyagram şablonları (topoloji)', auth: 'CA', ok: { 200: topo.DiagramTemplateList } })
  add({ method: 'post', path: '/diagrams:from-template', tag: 'diagrams', summary: 'Şablondan diyagram', auth: 'CA', body: topo.CreateDiagramFromTemplateInput, idempotency: 'required', ok: { 201: dgm.Diagram }, errors: [403, 404, 422] })
  add({ method: 'post', path: '/diagrams:from-compose', tag: 'diagrams', summary: 'docker compose YAML metninden topoloji diyagramı (CEO)', auth: 'C', body: topo.ComposeImportInput, idempotency: 'required', ok: { 201: dgm.Diagram }, errors: [403, 404, 422], description: 'Gövde yalnız YAML metnidir (en çok 100 KB); dosya sistemi okunmaz. Çok fazla takma ad (anchor bombası), özel etiket ya da geçersiz YAML 422 verir. Servisler kapsayıcı, ağlar bölge, yayınlanan portlar ana makineden kenar, hacimler hacim düğümü olur.' })
  add({ method: 'get', path: '/diagrams/{id}/pins', tag: 'diagrams', summary: 'Diyagram iğneleri', auth: 'CA', ok: { 200: dgm.DiagramPinList }, errors: [404] })
  add({ method: 'post', path: '/diagrams/{id}/pins', tag: 'diagrams', summary: 'Düğüme/kenara soru iğnele', auth: 'CA', body: dgm.CreateDiagramPinInput, ok: { 201: dgm.DiagramPin }, errors: [403, 404] })
  add({ method: 'get', path: '/diagrams/{id}/pin-threads', tag: 'diagrams', summary: 'İğne konuşmaları (soru + mesajlar)', auth: 'CA', ok: { 200: dgx.DiagramPinThreadList }, errors: [404], description: 'CEO görünümü: iğneli soru ve CEO/ajan mesaj dizisi. Müşteri görünümünde boş.' })
  add({ method: 'post', path: '/diagrams/{id}/pins/{pid}/messages', tag: 'diagrams', summary: 'İğneye mesaj (CEO ve ajan)', auth: 'CA', params: pParams, body: dgx.CreatePinMessageInput, ok: { 201: dgx.PinMessage }, errors: [403, 404, 422] })
  add({ method: 'get', path: '/diagrams/{id}/marks', tag: 'diagrams', summary: 'CEO işaretleri', auth: 'CA', ok: { 200: dgx.DiagramMarkList }, errors: [404] })
  add({ method: 'post', path: '/diagrams/{id}/marks', tag: 'diagrams', summary: 'Düğümleri işaretle: ajan için iş aç (CEO)', auth: 'C', body: dgx.CreateDiagramMarkInput, ok: { 201: dgx.DiagramMark }, errors: [403, 404, 422] })
  add({ method: 'post', path: '/files', tag: 'files', summary: 'Dosya yükle', auth: 'CA', multipart: fil.UploadFileForm, ok: { 201: fil.FileMeta }, errors: [403, 404], description: 'Tür içerikten doğrulanır; izinsiz tür ve boyut aşımı 422 validation_failed.' })
  add({ method: 'get', path: '/files/{sha}', tag: 'files', summary: 'Dosya içeriği', auth: 'CA', params: z.object({ sha: z.string().regex(/^[0-9a-f]{64}$/) }), ok: { 200: z.string().openapi({ type: 'string', format: 'binary' }) }, errors: [404], description: 'İçerik türü sunucunun doğruladığı tür; nosniff ve sandbox CSP başlıklarıyla.' })
  add({ method: 'post', path: '/projects/{id}/logo', tag: 'projects', summary: 'Proje logosu yükle', auth: 'C', multipart: fil.LogoForm, ok: { 200: fil.LogoResponse }, errors: [403, 404] })
  add({ method: 'get', path: '/search', tag: 'search', summary: 'Arama (FTS5)', auth: 'CA', query: sch.SearchQuery, ok: { 200: sch.SearchResponse } })

  /* ---------- WP-10: hızlı yakalama ve proje açılışı ---------- */
  add({ method: 'post', path: '/captures', tag: 'capture', summary: 'Hızlı yakalama (iş / beklenen / not)', auth: 'C', body: cap.CreateCaptureInput, idempotency: 'optional', ok: { 201: cap.CaptureCreated }, errors: [403, 404, 422], description: 'Tek metin + sayfa bağlamı (rota, seçili kayıt, seçili metin). Bağlam saklanır ve denetlenir; beklenen/iş seçili kayda bağlanır.' })
  add({ method: 'post', path: '/projects:init', tag: 'projects', summary: 'Proje açılışı (tek çağrı, idempotent)', auth: 'C', body: cap.InitProjectInput, ok: { 200: cap.InitProjectResult, 201: cap.InitProjectResult }, errors: [403, 422], description: 'Proje, yedi durum, etiketler, ilk faz ve müşteri/teknik plan belge taslağı. Aynı kod ikinci kez çağrılırsa eksikleri tamamlar (201 yalnız yeni proje).' })

  /* ---------- WP-11: git CI, PR geri bağı, sürüm notu ---------- */
  add({ method: 'get', path: '/issues/{id}/git', tag: 'git', summary: 'İşin CI, PR ve commit görünümü', auth: 'CA', ok: { 200: gci.IssueGitInfo }, errors: [404] })
  add({ method: 'put', path: '/projects/{id}/git/github', tag: 'git', summary: 'GitHub deposu adı (CI yoklaması için)', auth: 'C', body: gci.SetGithubRepoInput, ok: { 204: null }, errors: [404, 409] })
  add({ method: 'post', path: '/projects/{id}/git/ci/poll', tag: 'git', summary: 'CI sonuçlarını şimdi yokla', auth: 'C', ok: { 200: gci.CiPollResult }, errors: [404, 409], description: 'GitHub check-runs REST uçları, belirteç dosyasıyla. Webhook (`check_run`, `workflow_run`) aynı sonucu yerel kaynaktan getirir.' })
  add({ method: 'post', path: '/projects/{id}/git/release-notes', tag: 'git', summary: 'Sürüm notu taslağı üret', auth: 'C', body: gci.CreateReleaseNotesInput, ok: { 201: gci.ReleaseNotesCreated }, errors: [404, 409, 422], description: 'İki etiket arasındaki birleşen PR ve kapanan işlerden müşteri ve teknik bölümlü bir belge taslağı açar; CEO düzenler.' })

  /* ---------- İlk kurulum sihirbazı (setup) ---------- */
  const stepParam = z.object({ id: stp.SetupStepId })
  add({ method: 'get', path: '/setup', tag: 'setup', summary: 'Kurulum durumu', auth: 'none', ok: { 200: stp.SetupStatus }, errors: [401], description: 'Süper admin oluşturulana kadar kimliksiz; sonrasında yalnız CEO oturumu (401).' })
  add({ method: 'get', path: '/setup/environment', tag: 'setup', summary: 'Ortam kontrolü', auth: 'none', ok: { 200: stp.SetupEnvironment }, errors: [401], description: 'Kimlik kuralı `GET /setup` ile aynı.' })
  add({ method: 'get', path: '/setup/backup', tag: 'setup', summary: 'Yedekleme yapılandırma denetimi', auth: 'C', ok: { 200: stp.SetupBackup } })
  add({ method: 'post', path: '/setup/backup:test', tag: 'setup', summary: 'Test yedeği al', auth: 'C', ok: { 200: stp.SetupBackupTestResult }, description: 'Geçici dizine yedek alır, sonucu bildirir, dosyayı siler.' })
  add({ method: 'post', path: '/setup/steps/{id}:complete', tag: 'setup', summary: 'Kurulum adımını tamamla', auth: 'C', params: stepParam, ok: { 200: stp.SetupStatus }, errors: [409], description: 'Sunucu adımı yeniden doğrular (`admin` adımı süper admin oluşturulunca kendiliğinden tamamlanır).' })
  add({ method: 'post', path: '/setup/steps/{id}:skip', tag: 'setup', summary: 'Kurulum adımını atla', auth: 'C', params: stepParam, body: stp.SetupSkipInput, ok: { 200: stp.SetupStatus }, errors: [409] })
  add({ method: 'put', path: '/setup/steps/{id}/data', tag: 'setup', summary: 'Adım verisini kaydet', auth: 'C', params: stepParam, body: stp.SetupStepData, ok: { 200: stp.SetupStatus } })
  add({ method: 'post', path: '/setup/claude-connect', tag: 'setup', summary: 'Claude\'u tek tıkla bağla', auth: 'C', body: stp.ClaudeConnectInput, ok: { 200: stp.ClaudeConnectResult }, description: 'Ajanı (claude-code) ve token\'ı oluşturur; düz token dönmez. Yanıttaki komut 10 dk geçerli, tek kullanımlık kodla kurulum betiğini indirir.' })
  add({ method: 'get', path: '/setup/claude-install', tag: 'setup', summary: 'Claude kurulum betiği (tek kullanımlık)', auth: 'none', query: z.object({ code: z.string().min(20).max(80) }), ok: { 200: z.string().openapi({ type: 'string', description: 'text/x-shellscript; token betiğin içindedir' }) }, errors: [404], description: 'Kod tek kullanımlık ve 10 dk geçerlidir; ikinci istek ya da süre sonrası 404.' })
  add({ method: 'post', path: '/setup/agency-gate/confirm', tag: 'setup', summary: 'agency-gate kurulumunu onayla', auth: 'A', ok: { 204: null }, errors: [401, 403, 409], description: 'Bearer = yeni agency-gate token\'ı. Son tüketilen kurulumun token\'ı ise diğer etkin agency-gate token\'larını tek işlemde iptal eder (`rotated`). Aksi 409 `not_pending`.' })
  add({ method: 'get', path: '/setup/agent-test', tag: 'setup', summary: 'Ajan bağlantı testi (SSE)', auth: 'C', query: z.object({ tokenId: Ulid }), ok: { 200: z.string().openapi({ type: 'string', description: 'text/event-stream: `connected` olayı' }) }, errors: [404] })

  /* ---------- Karar zaman çizelgesi, ajan karnesi, sözlük, draw.io (WP-19) ---------- */
  add({ method: 'get', path: '/decisions/timeline', tag: 'decisions', summary: 'Karar zaman çizelgesi', auth: 'CA', query: ins.DecisionTimelineQuery, ok: { 200: ins.DecisionTimeline }, errors: [404], description: 'Kabul edilmiş ve yerine yenisi konmuş kararlar, kabul anına göre yeniden eskiye; neden, kaynak soru ve doğan spec bağlantılarıyla.' })
  add({ method: 'get', path: '/agents/scorecards', tag: 'agents', summary: 'Ajan karneleri', auth: 'C', query: ins.AgentScorecardQuery, ok: { 200: ins.AgentScorecardList }, description: 'Denetim, iş alımı, soru, kapı ve Runner ölçümlerinden türetilir; salt okunur.' })
  add({ method: 'get', path: '/glossary', tag: 'glossary', summary: 'Proje sözlüğü', auth: 'CA', query: gls.ListGlossaryQuery, ok: { 200: gls.GlossaryTermList }, errors: [404] })
  add({ method: 'post', path: '/glossary', tag: 'glossary', summary: 'Sözlüğe terim ekle', auth: 'CA', body: gls.CreateGlossaryTermInput, idempotency: 'optional', ok: { 201: gls.GlossaryTerm }, errors: [403, 404, 422] })
  add({ method: 'patch', path: '/glossary/{id}', tag: 'glossary', summary: 'Terimi güncelle', auth: 'C', body: gls.GlossaryTermPatch, ok: { 200: gls.GlossaryTerm }, errors: [404, 422] })
  add({ method: 'delete', path: '/glossary/{id}', tag: 'glossary', summary: 'Terimi sil', auth: 'C', ok: { 204: null }, errors: [404] })
  add({ method: 'post', path: '/diagrams:from-drawio', tag: 'diagrams', summary: 'draw.io dosyasından diyagram', auth: 'C', body: dgi.DrawioImportInput, idempotency: 'required', ok: { 201: dgm.Diagram }, errors: [403, 404, 422], description: 'Yalnız gönderilen XML işlenir (DTD/varlık reddedilir); sıkıştırılmış gövde açılır; düğüm ve kenar sınırları uygulanır.' })

  /* ---------- Haftalık CEO özeti ---------- */
  add({ method: 'post', path: '/digests:generate', tag: 'reports', summary: 'Haftalık özet oluştur', auth: 'C', body: dig.GenerateDigestInput, idempotency: 'optional', ok: { 200: dig.GenerateDigestResult, 201: dig.GenerateDigestResult }, errors: [409, 422], description: 'Yalnız CEO. ISO hafta başına tek `report` kaydı (tür `haftalik_ozet`); aynı hafta için varsa mevcut döner (200), `refresh` ile yeniden hesaplanır.' })
  add({ method: 'get', path: '/digests/this-week', tag: 'reports', summary: 'Bu hafta (canlı) ve son özet', auth: 'C', ok: { 200: dig.DigestThisWeek }, description: 'Pano kartı için: hafta başından bugüne canlı sayılar ve son haftalık özet bağlantısı.' })
  add({ method: 'get', path: '/digests/{id}', tag: 'reports', summary: 'Haftalık özet (yapısal)', auth: 'C', ok: { 200: dig.DigestView }, errors: [404] })

  /* ---------- Penpot bağlantıları (WP-9) ---------- */
  const pnpId = z.object({ id: Ulid })
  add({ method: 'get', path: '/penpot/config', tag: 'penpot', summary: 'Penpot yapılandırması', auth: 'C', ok: { 200: pnp.PenpotConfig }, description: 'Adres ve belirteç tanımlı mı bilgisi; belirteç değeri asla dönmez.' })
  add({ method: 'get', path: '/penpot/links', tag: 'penpot', summary: 'Penpot bağlantıları', auth: 'CA', query: pnp.ListPenpotLinksQuery, ok: { 200: pnp.PenpotLinkList }, errors: [404], description: 'Kayda ya da projeye göre. Müşteri görünümünde boş döner.' })
  add({ method: 'post', path: '/penpot/links', tag: 'penpot', summary: 'Kayda Penpot bağlantısı ekle', auth: 'CA', body: pnp.AddPenpotLinkInput, idempotency: 'optional', ok: { 201: pnp.PenpotLink }, errors: [403, 404, 422], description: 'Adres sunucuda yapılandırılmış Penpot ile doğrulanır (başka ana makine 422); üst veri ve küçük resim sunucuda alınır ve önbelleğe yazılır.' })
  add({ method: 'delete', path: '/penpot/links/{id}', tag: 'penpot', summary: 'Penpot bağlantısını kaldır', auth: 'CA', params: pnpId, ok: { 204: null }, errors: [403, 404] })
  add({ method: 'get', path: '/penpot/links/{id}/thumbnail', tag: 'penpot', summary: 'Küçük resim', auth: 'C', params: pnpId, ok: { 200: z.string().openapi({ type: 'string', format: 'binary' }) }, errors: [404], description: 'Yalnız png/jpeg/webp; nosniff ve kısıtlı CSP ile.' })

  /* ---------- Taşıma paketi (spec-0008) ---------- */
  add({ method: 'post', path: '/exports', tag: 'transfer', summary: 'Proje(ler)i ya da tüm örneği `.tabtab` paketine dışa aktar', auth: 'C', body: xfr.ExportRequest, ok: { 202: xfr.TransferJob }, errors: [404, 409], description: 'Yalnız CEO. Arka plan işi: ilerleme `/exports/{id}/events` (SSE), sonuçta tek kullanımlık 1 saatlik indirme yolu. Parola verilmezse `unencrypted: true` gerekir. Parola, oturum, token, webhook/SMTP/Penpot gizlileri pakete asla girmez.' })
  add({ method: 'get', path: '/exports/{id}', tag: 'transfer', summary: 'Dışa aktarma işinin durumu', auth: 'C', ok: { 200: xfr.TransferJob }, errors: [404] })
  add({ method: 'get', path: '/exports/{id}/events', tag: 'transfer', summary: 'Dışa aktarma ilerlemesi (SSE)', auth: 'C', ok: { 200: z.string() }, errors: [404], description: 'text/event-stream: `progress` olayları, sonunda `done` ya da `failed` (iş nesnesi).' })
  add({ method: 'get', path: '/exports/{id}/download', tag: 'transfer', summary: 'Paketi indir (tek kullanımlık)', auth: 'C', query: z.object({ t: z.string() }), ok: { 200: z.string().openapi({ type: 'string', format: 'binary' }) }, errors: [404], description: 'Bağlantı bir kez çalışır ve 1 saat sonra düşer; indirme bitince sunucudaki dosya silinir.' })
  add({ method: 'post', path: '/imports', tag: 'transfer', summary: 'Paketi yükle ve çözümle (kuru çalıştırma analizi)', auth: 'C', multipart: xfr.ImportUploadForm, ok: { 201: xfr.ImportSession }, errors: [415], description: 'Akarak diske yazılır (sınır `TABTAB_IMPORT_MAX_BYTES`). Girdi özetleri doğrulanır, şema sürümü denetlenir (daha yeni paket 422 newer_schema). Veritabanına dokunmaz; sayılar, çakışmalar ve eşleme seçenekleri döner.' })
  add({ method: 'get', path: '/imports/{id}', tag: 'transfer', summary: 'İçe aktarma oturumu (analiz) ya da son iş', auth: 'C', ok: { 200: xfr.ImportSession }, errors: [404] })
  add({ method: 'post', path: '/imports/{id}/apply', tag: 'transfer', summary: 'Eşlemeyi uygula (proje başına tek işlem)', auth: 'C', body: xfr.ImportApplyRequest, ok: { 202: xfr.TransferJob }, errors: [404, 409], description: 'Eylemler: `merge` (kimlikler korunur; var olanla birleşir, yerel yeni düzenleme ezilmez), `new` (kimlik ve anahtarlar yeniden üretilir, yeni kod), `skip`. Başka kurulumdan gelen paketi var olan projeyle birleştirmek `confirmMerge` ister. `dryRun`: işlemi geri alarak sayıları raporlar.' })
  add({ method: 'get', path: '/imports/{id}/events', tag: 'transfer', summary: 'İçe aktarma ilerlemesi (SSE)', auth: 'C', ok: { 200: z.string() }, errors: [404] })
  add({ method: 'get', path: '/imports/{id}/job', tag: 'transfer', summary: 'İçe aktarma uygulama işinin durumu', auth: 'C', ok: { 200: xfr.TransferJob }, errors: [404] })
  add({ method: 'delete', path: '/imports/{id}', tag: 'transfer', summary: 'Yüklenen paketi at', auth: 'C', ok: { 204: null }, errors: [404] })

  return r
}

export const OPENAPI_VERSION = '0.0.0'

/** OpenAPI 3.1 belgesi (spec §8). `GET /api/v1/openapi.json` bunu döner. */
export function generateOpenApiDocument(version: string = OPENAPI_VERSION) {
  const registry = buildRegistry()
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'TabTab API', version, description: 'TabTab REST API (spec-0001 §8). Hata gövdesi application/problem+json (RFC 9457).' },
    servers: [{ url: '/api/v1' }],
  })
}
