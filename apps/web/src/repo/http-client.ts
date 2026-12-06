import { Me, Problem } from '@tabtab/api-contract'
import { messageFor } from './messages'
import { fail, succeed, type Result } from './types'
import { ulid } from './ulid'

/**
 * CSRF belirteci tek kaynaktır: `GET /me` ve giriş her çağrıda yenisini verir ve eskisini geçersiz kılar (§8.1).
 * Bu yüzden belirteç sekmeler arasında paylaşılır: sessionStorage (sekme yenilenince) + BroadcastChannel (açık sekmeler).
 * Bir sekme yeni belirteç alınca diğerleri hemen onu kullanır; böylece biri `/me` çağırınca ötekinin yazması 403 almaz.
 */
type MeT = ReturnType<typeof Me.parse>

export interface CsrfStore {
  get(): string | null
  set(token: string | null): void
  /** Başka sekmeden belirteç gelince çağrılır (testte ve sekme dışı dinleyiciler için). */
  subscribe?(f: (token: string | null) => void): () => void
}

const CSRF_KEY = 'tabtab.csrf'
const CSRF_CHANNEL = 'tabtab-csrf'

export function createCsrfStore(): CsrfStore {
  let mem: string | null = null
  try {
    mem = sessionStorage.getItem(CSRF_KEY)
  } catch {
    /* sessionStorage yok: yalnız bellek */
  }
  const listeners = new Set<(t: string | null) => void>()
  const persist = (t: string | null) => {
    try {
      if (t) sessionStorage.setItem(CSRF_KEY, t)
      else sessionStorage.removeItem(CSRF_KEY)
    } catch {
      /* yok say */
    }
  }
  let channel: BroadcastChannel | null = null
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CSRF_CHANNEL)
      channel.onmessage = (e: MessageEvent) => {
        const t = (e.data as { token?: string | null } | null)?.token
        if (t !== null && typeof t !== 'string') return
        mem = t ?? null
        persist(mem)
        listeners.forEach((f) => f(mem))
      }
    }
  } catch {
    channel = null
  }
  return {
    get: () => mem,
    set(t) {
      mem = t
      persist(t)
      try {
        channel?.postMessage({ token: t })
      } catch {
        /* yok say */
      }
    },
    subscribe(f) {
      listeners.add(f)
      return () => {
        listeners.delete(f)
      }
    },
  }
}

/** zod şemasının istemcinin kullandığı yüzü (web, zod'a doğrudan bağımlı olmaz). */
export interface Schema<T> {
  safeParse(v: unknown): { success: true; data: T } | { success: false }
}

export interface HttpClientOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  csrf?: CsrfStore
  /** Yalnız `401 unauthenticated` çağrılır (§12.1, C-28): giriş ekranına yönlendirme. */
  onUnauthenticated?: () => void
  newKey?: () => string
}

export interface RequestOptions<T = null> {
  body?: unknown
  /** Dosya yükleme: `multipart/form-data` (Content-Type tarayıcıdan, sınırla birlikte). `body` ile birlikte verilmez. */
  form?: FormData
  /** Başarı gövdesinin api-contract şeması; gövde bununla doğrulanır. Yoksa gövde yok sayılır (204). */
  schema?: Schema<T>
  /** true: önbellekteki ETag `If-Match` olarak gider (yoksa önce GET ile alınır). Dize: açık değer. */
  ifMatch?: boolean | string
  /** Gizli içeren uç (`/auth/*`, token): Idempotency-Key gönderilmez (§8.1). */
  secret?: boolean
  /** Giriş uçları: 401 giriş ekranına yönlendirmez. */
  noRedirect?: boolean
  /** Eylem uçlarında (`/issues/{id}:move`) ETag'in okunacağı/yazılacağı kaynak yolu (`/issues/{id}`). */
  resource?: string
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const stripQuery = (p: string) => p.split('?')[0]!

export class HttpClient {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  readonly csrf: CsrfStore
  private readonly onUnauthenticated?: () => void
  private readonly newKey: () => string
  /** ETag önbelleği (`W/"<id>:<rowVersion>"`), yol başına. */
  private readonly etags = new Map<string, string>()

  constructor(o: HttpClientOptions = {}) {
    this.baseUrl = (o.baseUrl ?? '/api/v1').replace(/\/$/, '')
    this.fetchImpl = o.fetchImpl ?? ((...a) => fetch(...a))
    this.csrf = o.csrf ?? createCsrfStore()
    this.onUnauthenticated = o.onUnauthenticated
    this.newKey = o.newKey ?? ulid
  }

  /** Tam adres (bağlantı/indirme için; `fetch` kullanmayan GET). */
  urlFor(path: string): string {
    return `${this.baseUrl}${path}`
  }

  private meInFlight: Promise<Result<MeT>> | null = null

  /**
   * `GET /me` (tek uçuş): CEO ise yeni CSRF belirtecini saklar ve diğer sekmelere yayar.
   * Oturum denetimi ve CSRF yenileme aynı çağrıdır; eşzamanlı çağrılar tek istekte birleşir.
   */
  fetchMe(): Promise<Result<MeT>> {
    this.meInFlight ??= this.request('GET', '/me', { schema: Me, noRedirect: true })
      .then((r) => {
        if (r.ok && r.data.kind === 'ceo' && r.data.csrfToken) this.csrf.set(r.data.csrfToken)
        return r
      })
      .finally(() => {
        this.meInFlight = null
      })
    return this.meInFlight
  }

  etagOf(path: string): string | undefined {
    return this.etags.get(stripQuery(path))
  }

  /** Aynı GET aynı anda birden çok bileşenden istenirse tek istekte birleşir (sayfa başına çağrı sayısını düşürür). */
  private readonly getInFlight = new Map<string, Promise<Result<unknown>>>()

  async request<T = null>(method: string, path: string, opts: RequestOptions<T> = {}): Promise<Result<T>> {
    if (method !== 'GET') return this.requestWithCsrfRetry(method, path, opts)
    const k = `${path}|${opts.schema ? 1 : 0}`
    const hit = this.getInFlight.get(k)
    if (hit) return hit as Promise<Result<T>>
    const p = this.getWithBackoff(path, opts).finally(() => {
      this.getInFlight.delete(k)
    })
    this.getInFlight.set(k, p as Promise<Result<unknown>>)
    return p
  }

  /** 429 (hız sınırı): GET en çok 3 kez, üstel bekleme (Retry-After varsa o) ile yeniden denenir; kullanıcıya hata yerine gecikme görünür. */
  private async getWithBackoff<T>(path: string, opts: RequestOptions<T>): Promise<Result<T>> {
    let r = await this.requestWithCsrfRetry('GET', path, opts)
    for (let i = 0; i < 3 && !r.ok && r.status === 429; i++) {
      await new Promise((res) => setTimeout(res, this.backoffMs(i)))
      r = await this.requestWithCsrfRetry('GET', path, opts)
    }
    return r
  }

  private backoffMs(attempt: number): number {
    return Math.min(8_000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250)
  }

  private async requestWithCsrfRetry<T = null>(method: string, path: string, opts: RequestOptions<T> = {}): Promise<Result<T>> {
    const r = await this.requestOnce(method, path, opts)
    // Belirteç başka bir `/me` çağrısıyla geçersiz kalmış olabilir: bir kez yenile, aynı istekle yeniden dene.
    if (!r.ok && r.status === 403 && r.code === 'csrf' && !opts.noRedirect && UNSAFE.has(method)) {
      this.csrf.set(null)
      const me = await this.fetchMe()
      if (me.ok && this.csrf.get()) return this.requestOnce(method, path, opts)
    }
    return r
  }

  private async requestOnce<T = null>(method: string, path: string, opts: RequestOptions<T>): Promise<Result<T>> {
    type Out = T
    const key = stripQuery(opts.resource ?? path)
    if (UNSAFE.has(method) && !opts.noRedirect && !this.csrf.get()) await this.fetchMe()
    const headers: Record<string, string> = { Accept: 'application/json, application/problem+json' }
    if (opts.body !== undefined && !opts.form) headers['Content-Type'] = 'application/json'
    if (UNSAFE.has(method)) {
      const t = this.csrf.get()
      if (t) headers['X-CSRF-Token'] = t
      if (!opts.secret) headers['Idempotency-Key'] = this.newKey()
    }
    if (opts.ifMatch) {
      let tag = typeof opts.ifMatch === 'string' ? opts.ifMatch : this.etags.get(key)
      if (!tag) {
        await this.request('GET', opts.resource ?? path)
        tag = this.etags.get(key)
      }
      if (tag) headers['If-Match'] = tag
    }
    let res: Response
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, { method, headers, credentials: 'same-origin', body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)) })
    } catch {
      return fail('network', messageFor(0, null)) as Result<Out>
    }
    if (!res.ok) return (await this.problem(res, key, opts.noRedirect === true)) as Result<Out>
    const tag = res.headers.get('ETag')
    if (tag) this.etags.set(key, tag)
    else if (UNSAFE.has(method)) this.etags.delete(key)
    if (res.status === 204 || !opts.schema) {
      if (res.status !== 204) await res.body?.cancel().catch(() => undefined)
      return succeed(null) as Result<Out>
    }
    let json: unknown
    try {
      json = await res.json()
    } catch {
      return fail('bad_response', 'Sunucu yanıtı okunamadı.', res.status) as Result<Out>
    }
    const parsed = opts.schema.safeParse(json)
    if (!parsed.success) return fail('bad_response', 'Sunucu yanıtı beklenen biçimde değil.', res.status) as Result<Out>
    return succeed(parsed.data) as Result<Out>
  }

  private async problem(res: Response, key: string, noRedirect: boolean): Promise<Result<never>> {
    let p: Problem | null = null
    try {
      const r = Problem.safeParse(await res.json())
      if (r.success) p = r.data
    } catch {
      /* gövde yok ya da JSON değil */
    }
    const code = p?.code ?? `http_${res.status}`
    if (res.status === 412 || code === 'version_conflict') this.etags.delete(key)
    if (res.status === 401 && code === 'unauthenticated' && !noRedirect) {
      this.csrf.set(null)
      this.onUnauthenticated?.()
    }
    return fail(code, messageFor(res.status, p), res.status, p?.errors?.map((e) => e.path))
  }
}
