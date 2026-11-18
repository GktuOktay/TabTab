import { Problem } from '@tabtab/api-contract'
import { messageFor } from './messages'
import { fail, succeed, type Result } from './types'
import { ulid } from './ulid'

/** CSRF belirteci yalnız giriş yanıtında döner (sunucu yeniden vermez); sekme yenilenince kaybolmasın diye sessionStorage'da da tutulur. */
export interface CsrfStore {
  get(): string | null
  set(token: string | null): void
}

const CSRF_KEY = 'tabtab.csrf'
export function createCsrfStore(): CsrfStore {
  let mem: string | null = null
  try {
    mem = sessionStorage.getItem(CSRF_KEY)
  } catch {
    /* sessionStorage yok: yalnız bellek */
  }
  return {
    get: () => mem,
    set(t) {
      mem = t
      try {
        if (t) sessionStorage.setItem(CSRF_KEY, t)
        else sessionStorage.removeItem(CSRF_KEY)
      } catch {
        /* yok say */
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
  /** Başarı gövdesinin api-contract şeması; gövde bununla doğrulanır. Yoksa gövde yok sayılır (204). */
  schema?: Schema<T>
  /** true: önbellekteki ETag `If-Match` olarak gider (yoksa önce GET ile alınır). Dize: açık değer. */
  ifMatch?: boolean | string
  /** Gizli içeren uç (`/auth/*`, token): Idempotency-Key gönderilmez (§8.1). */
  secret?: boolean
  /** Giriş uçları: 401 giriş ekranına yönlendirmez. */
  noRedirect?: boolean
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

  etagOf(path: string): string | undefined {
    return this.etags.get(stripQuery(path))
  }

  async request<T = null>(method: string, path: string, opts: RequestOptions<T> = {}): Promise<Result<T>> {
    type Out = T
    const key = stripQuery(path)
    const headers: Record<string, string> = { Accept: 'application/json, application/problem+json' }
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
    if (UNSAFE.has(method)) {
      const t = this.csrf.get()
      if (t) headers['X-CSRF-Token'] = t
      if (!opts.secret) headers['Idempotency-Key'] = this.newKey()
    }
    if (opts.ifMatch) {
      let tag = typeof opts.ifMatch === 'string' ? opts.ifMatch : this.etags.get(key)
      if (!tag) {
        await this.request('GET', path)
        tag = this.etags.get(key)
      }
      if (tag) headers['If-Match'] = tag
    }
    let res: Response
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, { method, headers, credentials: 'same-origin', body: opts.body === undefined ? undefined : JSON.stringify(opts.body) })
    } catch {
      return fail('network', messageFor(0, null)) as Result<Out>
    }
    if (!res.ok) return (await this.problem(res, key, opts.noRedirect === true)) as Result<Out>
    const tag = res.headers.get('ETag')
    if (tag) this.etags.set(key, tag)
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
    return fail(code, messageFor(res.status, p), res.status)
  }
}
