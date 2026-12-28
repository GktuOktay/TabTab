import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { assertOutsideTx } from '../db/async.js'
import type { CiFetcher, RawCheck } from './ports.js'

// GitHub check-runs okuyucusu (WP-11): `gh` aracı yok, yalnız REST + belirteç DOSYASI. Belirteç her çağrıda dosyadan okunur
// (döndürme için), günlüğe ya da hata iletisine yazılmaz. Yalnız okur: `GET /repos/{o}/{r}/commits/{sha}/check-runs`.

const Runs = z.object({
  check_runs: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable().optional(),
      html_url: z.string().nullable().optional(),
    }),
  ),
})

const STATUS: Record<string, RawCheck['status']> = { queued: 'queued', in_progress: 'in_progress', completed: 'completed', waiting: 'queued', pending: 'queued', requested: 'queued' }

export class GithubCiFetcher implements CiFetcher {
  constructor(
    private readonly api: string,
    private readonly tokenFile: string | undefined,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private token(): string | null {
    if (!this.tokenFile) return null
    try {
      return readFileSync(this.tokenFile, 'utf8').trim() || null
    } catch {
      return null
    }
  }

  async checkRuns(githubRepo: string, sha: string): Promise<RawCheck[]> {
    assertOutsideTx('github')
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(githubRepo) || !/^[0-9a-f]{7,64}$/.test(sha)) throw new Error('geçersiz depo ya da sha')
    const headers: Record<string, string> = { accept: 'application/vnd.github+json', 'user-agent': 'tabtab-ci-poll', 'x-github-api-version': '2022-11-28' }
    const t = this.token()
    if (t) headers.authorization = `Bearer ${t}`
    const r = await this.fetchFn(`${this.api}/repos/${githubRepo}/commits/${sha}/check-runs?per_page=100`, { headers, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error(`github ${r.status}`)
    const parsed = Runs.parse(await r.json())
    return parsed.check_runs.map((c) => ({ name: c.name.slice(0, 200), status: STATUS[c.status] ?? 'in_progress', conclusion: c.conclusion ?? null, url: c.html_url ?? null }))
  }
}
