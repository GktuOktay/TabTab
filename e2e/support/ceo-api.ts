import type { Page } from '@playwright/test'

// CEO REST istemcisi: tarayıcı sayfası içinde `fetch` (aynı origin, çerez, Origin başlığı) + sanal authenticator ile imza.
// Tohum veri ve doğrulama içindir; ekran eylemleri testlerde arayüzden yapılır.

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

  /** Passkey ile giriş (oturum çerezi bu sayfanın bağlamına yazılır). */
  async login(): Promise<void> {
    const r = await this.page.evaluate(async () => {
      const dec = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
      const enc = (b: ArrayBuffer | null) => (b === null ? null : btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))
      const post = (p: string, b: unknown) => fetch(`/api/v1${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
      const o = (await (await post('/auth/login/options', {})).json()) as { nonce: string; options: { challenge: string; allowCredentials?: Array<{ id: string }>; rpId?: string } }
      const cred = (await navigator.credentials.get({ publicKey: { challenge: dec(o.options.challenge), rpId: o.options.rpId, userVerification: 'required', allowCredentials: o.options.allowCredentials?.map((c) => ({ id: dec(c.id), type: 'public-key' as const })) } })) as PublicKeyCredential
      const resp = cred.response as AuthenticatorAssertionResponse
      const v = await post('/auth/login/verify', {
        nonce: o.nonce,
        assertion: { id: cred.id, rawId: enc(cred.rawId), type: 'public-key', response: { clientDataJSON: enc(resp.clientDataJSON), authenticatorData: enc(resp.authenticatorData), signature: enc(resp.signature), userHandle: enc(resp.userHandle) } },
      })
      return { status: v.status, text: await v.text() }
    })
    if (r.status !== 200) throw new Error(`login ${r.status}: ${r.text}`)
    this.csrf = null
  }

  /** İstek; CSRF `GET /me` ile alınır, 403 csrf olursa bir kez yenilenir. */
  async call<T = any>(method: string, path: string, o: Call = {}): Promise<ApiResult<T>> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const unsafe = method !== 'GET' && method !== 'HEAD'
    for (let attempt = 0; attempt < 2; attempt++) {
      if (unsafe && !this.csrf) this.csrf = ((await this.raw('GET', '/me')).json as { csrfToken?: string }).csrfToken ?? null
      let r = await this.raw(method, path, o)
      // CEO kovası sabit pencere (600/dk); pencere sınırında 429 gelebilir. Kural istek işlenmeden reddeder: beklemek ve yeniden denemek güvenlidir.
      for (let wait = 0; r.status === 429 && wait < 6; wait++) {
        await new Promise((ok) => setTimeout(ok, 10_000))
        r = await this.raw(method, path, o)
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

  /** `/sign/options` + sanal authenticator assertion'ı (UV). */
  async signed(s: Subject): Promise<{ nonce: string; assertion: unknown }> {
    const opt = await this.call<{ nonce: string; challenge: string; allowCredentials: Array<{ id: string }> }>('POST', '/sign/options', { body: s })
    if (opt.status !== 200) throw new Error(`sign/options ${opt.status}: ${JSON.stringify(opt.json)}`)
    const assertion = await this.page.evaluate(async (o) => {
      const dec = (x: string) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
      const enc = (b: ArrayBuffer | null) => (b === null ? null : btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))
      const cred = (await navigator.credentials.get({ publicKey: { challenge: dec(o.challenge), userVerification: 'required', allowCredentials: o.allowCredentials.map((c) => ({ id: dec(c.id), type: 'public-key' as const })) } })) as PublicKeyCredential
      const r = cred.response as AuthenticatorAssertionResponse
      return { id: cred.id, rawId: enc(cred.rawId), type: 'public-key', response: { clientDataJSON: enc(r.clientDataJSON), authenticatorData: enc(r.authenticatorData), signature: enc(r.signature), userHandle: enc(r.userHandle) } }
    }, opt.json)
    return { nonce: opt.json.nonce, assertion }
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

  /** Soru → cevap → karar → kabul (WebAuthn). */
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

  /** Ajan hesabı + token (passkey onaylı); düz token yalnız bellekte. */
  async agent(id: string, scopes: string[], projects: string[] | '*' = '*') {
    await this.ok(this.call('POST', '/agents', { body: { id, displayName: id } }))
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
