import { RunnerInbox, RunnerRun } from '@tabtab/api-contract'
import { AuthError, type Inbox, type InboxEvent, type RunInput, type RunRecord, type TabTabApi } from './types.js'

// TabTab REST istemcisi (Bearer). Token her istekte `readToken()` ile okunur (döndürme/yenileme sürerken yeniden başlatma gerekmez);
// hata iletilerinde asla başlık ya da token bulunmaz.

export class HttpApi implements TabTabApi {
  constructor(
    private readonly base: string,
    private readonly readToken: () => string,
  ) {}

  private async call(method: 'GET' | 'POST', path: string, o: { body?: unknown; signal?: AbortSignal | undefined; timeoutMs: number }): Promise<unknown> {
    const timeout = AbortSignal.timeout(o.timeoutMs)
    const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout
    const res = await fetch(`${this.base}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${this.readToken()}`, accept: 'application/json', ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
      signal,
    })
    if (res.status === 401 || res.status === 403) throw new AuthError(res.status)
    if (!res.ok) throw new Error(`TabTab ${method} ${path} failed: HTTP ${res.status}`)
    return res.json()
  }

  async inbox(o: { cursor: string | undefined; waitSec: number; signal?: AbortSignal | undefined }): Promise<Inbox> {
    const q = new URLSearchParams({ wait: String(o.waitSec) })
    if (o.cursor) q.set('cursor', o.cursor)
    return RunnerInbox.parse(await this.call('GET', `/agent/inbox?${q}`, { signal: o.signal, timeoutMs: (o.waitSec + 20) * 1000 }))
  }

  async recordRun(input: RunInput): Promise<RunRecord> {
    return RunnerRun.parse(await this.call('POST', '/agent/runner-runs', { body: input, timeoutMs: 20_000 }))
  }

  async runStarted(item: { itemKind: InboxEvent['itemKind']; itemId: string }): Promise<void> {
    await this.call('POST', '/agent/runner-runs/start', { body: item, timeoutMs: 10_000 })
  }
}
