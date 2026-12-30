import { expect, type Page } from '@playwright/test'

// CEO REST istemcisi: tarayıcı sayfası içinde `fetch` (aynı origin, çerez, Origin başlığı). İmza/onay oturumla yapılır (ADR-0008);
// isteğe bağlı passkey kanıtı yalnız `passkey` testlerinde kullanılır. Tohum veri ve doğrulama içindir; ekran eylemleri testlerde arayüzden yapılır.

export interface ApiResult<T = any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  status: number
  etag: string | null
  json: T
}

export interface Call {
  body?: unknown
  /** `If-Match` (ETag). */
  match?: string
  headers?: Record<string, string>
}

type Subject = { subjectType: 'spec' | 'approval' | 'decision' | 'credential' | 'token' | 'policy'; subjectId: string; versionN?: number; bind?: unknown }

export class CeoApi {
  private csrf: string | null = null
  constructor(readonly page: Page) {}

  /** Parola ile giriş (oturum çerezi bu sayfanın bağlamına yazılır). */
  async login(username = 'ceo', password = 'kirmizi-armut-12-gece'): Promise<void> {
    const r = await this.page.evaluate(
      async (b) => {
        const v = await fetch('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
        return { status: v.status, text: await v.text() }
      },
      { username, password },
    )
    if (r.status !== 200) throw new Error(`login ${r.status}: ${r.text}`)
    this.csrf = null
  }

  /** İstek; CSRF `GET /me` ile alınır, 403 csrf olursa bir kez yenilenir. */
  async call<T = any>(method: string, path: string, o: Call = {}): Promise<ApiResult<T>> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const unsafe = method !== 'GET' && method !== 'HEAD'
    for (let attempt = 0; attempt < 2; attempt++) {
      if (unsafe && !this.csrf) this.csrf = ((await this.raw('GET', '/me')).json as { csrfToken?: string }).csrfToken ?? null
      // CEO kovası sabit pencere (600/dk); pencere sınırında 429 gelebilir. Kural istek işlenmeden reddeder: beklemek ve yeniden denemek güvenlidir.
      // Sabit bekleme yerine, 429 kalkana dek yoklanır (en çok 60 sn).
      let r = await this.raw(method, path, o)
      if (r.status === 429) {
        await expect
          .poll(async () => (r = await this.raw(method, path, o)).status, { message: `${method} ${path}: CEO kovası açılmadı`, timeout: 60_000, intervals: [2_000, 4_000, 8_000] })
          .not.toBe(429)
      }
      if (unsafe && r.status === 403 && (r.json as { code?: string })?.code === 'csrf' && attempt === 0) {
        this.csrf = null
        continue
      }
      return r
    }
    throw new Error('unreachable')
  }

  private raw<T = any>(method: string, path: string, o: Call = {}): Promise<ApiResult<T>> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const headers: Record<string, string> = { ...(o.headers ?? {}) }
    if (o.body !== undefined) headers['content-type'] = 'application/json'
    if (o.match) headers['if-match'] = o.match
    if (method !== 'GET' && this.csrf) headers['x-csrf-token'] = this.csrf
    return this.page.evaluate(
      async ({ method, path, headers, body }) => {
        const r = await fetch(`/api/v1${path}`, { method, headers, credentials: 'same-origin', ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
        const text = await r.text()
        let json: unknown = null
        try {
          json = text ? JSON.parse(text) : null
        } catch {
          json = text
        }
        return { status: r.status, etag: r.headers.get('etag'), json }
      },
      { method, path, headers, body: o.body },
    ) as Promise<ApiResult<T>>
  }

  /** Dosya yükleme (multipart): tarayıcıda `FormData` + `fetch`; CSRF ve oturum çerezi sayfadan. */
  async upload(path: string, file: { name: string; base64: string }, fields: Record<string, string> = {}): Promise<ApiResult> {
    for (let attempt = 0; ; attempt++) {
      // CSRF belirteci her `GET /me` ile (arayüz de çağırır) yenilenir: 403 csrf olursa bir kez yenile.
      if (!this.csrf) this.csrf = ((await this.raw('GET', '/me')).json as { csrfToken?: string }).csrfToken ?? null
      const r = (await this.page.evaluate(
        async ({ path, file, fields, csrf }) => {
          const form = new FormData()
          for (const [k, v] of Object.entries(fields)) form.append(k, v)
          form.append('file', new Blob([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))]), file.name)
          const r = await fetch(`/api/v1${path}`, { method: 'POST', credentials: 'same-origin', headers: csrf ? { 'x-csrf-token': csrf } : {}, body: form })
          const text = await r.text()
          let json: unknown = null
          try {
            json = text ? JSON.parse(text) : null
          } catch {
            json = text
          }
          return { status: r.status, etag: r.headers.get('etag'), json }
        },
        { path, file, fields, csrf: this.csrf },
      )) as ApiResult
      if (r.status === 403 && (r.json as { code?: string })?.code === 'csrf' && attempt === 0) {
        this.csrf = null
        continue
      }
      return r
    }
  }

  /**
   * Adım-yukarı kanıtı (ADR-0008): oturum yeter, bu yüzden boş nesne döner (`...s` gövdeye bir şey eklemez). Eski çağrı yerleri
   * değişmeden çalışır; passkey (isteğe bağlı) kanıtı gereken testler `/sign/options` ile kendi assertion'ını üretir.
   */
  async signed(_s: Subject): Promise<{ nonce?: string; assertion?: unknown }> { // eslint-disable-line @typescript-eslint/no-unused-vars
    return {}
  }

  /* ---- tohum yardımcıları ---- */
  async ok<T = any>(r: Promise<ApiResult<T>>, expect: number | number[] = [200, 201, 204]): Promise<ApiResult<T>> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const x = await r
    const want = Array.isArray(expect) ? expect : [expect]
    if (!want.includes(x.status)) throw new Error(`beklenmeyen ${x.status}: ${JSON.stringify(x.json)}`)
    return x
  }

  async project(code: string, title = `Proje ${code}`) {
    return (await this.ok(this.call('POST', '/projects', { body: { code, title, startDate: '2026-01-01', targetDate: '2026-12-31' } }))).json
  }

  /** Soru → cevap → karar → kabul (oturum). */
  async decision(projectId: string, title = 'Hangi veritabanı?') {
    const q = (await this.ok(this.call('POST', '/questions', { body: { projectId, title, body: 'Bağlam', options: [{ label: 'SQLite', pros: 'basit', cons: 'tek yazıcı' }, { label: 'PostgreSQL', pros: 'ölçek', cons: 'işletme' }] } }))).json
    const detail = await this.ok(this.call('GET', `/questions/${q.id}`))
    const ans = await this.ok(this.call('POST', `/questions/${q.id}/answer`, { match: detail.etag!, body: { optionId: detail.json.options[0].id, comment: 'tamam' } }))
    const dec = await this.ok(this.call('POST', `/questions/${q.id}:to-decision`, { match: ans.etag! }))
    const chosen = dec.json.options[0].id as string
    const s = await this.signed({ subjectType: 'decision', subjectId: dec.json.id, bind: { action: 'accept', optionId: chosen } })
    return (await this.ok(this.call('POST', `/decisions/${dec.json.id}:accept`, { match: dec.etag!, body: { optionId: chosen, ...s } }))).json
  }

  async spec(projectId: string, lane: 1 | 2 | 3, title: string, body: string, questionTitle?: string) {
    const d = await this.decision(projectId, questionTitle)
    return (await this.ok(this.call('POST', `/decisions/${d.id}:create-spec`, { body: { lane, title, body } }))).json
  }

  async getSpec(id: string) {
    const r = await this.ok(this.call('GET', `/specs/${id}`))
    return { spec: r.json, etag: r.etag! }
  }

  async submit(id: string) {
    return this.ok(this.call('POST', `/specs/${id}:submit`, { match: (await this.getSpec(id)).etag }))
  }

  async revise(id: string, body: string, note: string) {
    return this.ok(this.call('POST', `/specs/${id}/versions`, { match: (await this.getSpec(id)).etag, body: { body, note } }))
  }

  async sign(id: string) {
    const { spec, etag } = await this.getSpec(id)
    const s = await this.signed({ subjectType: 'spec', subjectId: id, versionN: spec.versionN })
    return this.ok(this.call('POST', `/specs/${id}/sign`, { match: etag, body: { versionN: spec.versionN, bodyHash: spec.bodyHash, ...s } }))
  }

  /** Kaydın görünürlüğünü CEO olarak değiştirir (`PATCH /{tür}/{id}/visibility`, If-Match). */
  async setVisibility(type: 'issues' | 'questions' | 'specs' | 'projects' | 'decisions', id: string, visibility: 'customer' | 'internal') {
    const cur = await this.ok(this.call('GET', `/${type}/${id}`))
    return this.ok(this.call('PATCH', `/${type}/${id}/visibility`, { match: cur.etag!, body: { visibility } }))
  }

  /** Ajan hesabı + token (oturum onaylı); düz token yalnız bellekte. */
  async agent(id: string, scopes: string[], projects: string[] | '*' = '*') {
    // `agency-gate` tek kimliktir: ikinci çağrı yalnız yeni token açar.
    const created = this.call('POST', '/agents', { body: { id, displayName: id } })
    if (id !== 'agency-gate' || (await created).status !== 409) await this.ok(created)
    const grant = { scopes, projects, ttlDays: 14 }
    const s = await this.signed({ subjectType: 'token', subjectId: id, bind: grant })
    const r = await this.ok(this.call('POST', `/agents/${id}/tokens`, { body: { ...grant, ...s } }))
    return { id, tokenId: r.json.tokenId as string, token: r.json.token as string }
  }
}

/** Ajan (Bearer) REST çağrısı: Node tarafı, çerezsiz. */
let idemN = 0
export async function agentRest(origin: string, token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { authorization: `Bearer ${token}`, ...headers }
  if (method === 'POST') h['idempotency-key'] = `e2e-${Date.now()}-${++idemN}-abcdefgh`
  if (body !== undefined) h['content-type'] = 'application/json'
  const r = await fetch(`${origin}/api/v1${path}`, { method, headers: h, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
  const text = await r.text()
  return { status: r.status, json: text ? (JSON.parse(text) as any) : null } // eslint-disable-line @typescript-eslint/no-explicit-any
}
