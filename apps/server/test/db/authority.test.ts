import { rmSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { formatEtag, MCP_TOOL_CATALOG } from '@tabtab/api-contract'
import { BackupService } from '../../src/backup/service.js'
import { domainClock } from '../../src/clock.js'
import { asyncOf, type SqliteAsyncDb } from '../../src/db/async.js'
import { JobRunner } from '../../src/jobs/runner.js'
import { standardJobs, type StandardJobsDeps } from '../../src/jobs/standard.js'
import { ulidIdGen } from '../../src/ids.js'
import { runInline } from '../../src/jobs/worker.js'
import { bodySchema, buildWorld, gen, overrides, urlFor, type World } from '../archive/matrix-kit.js'
import { routeKey } from '../archive/route-classes.js'
import { identityEnv } from '../auth/env.js'
import { FakeAge } from '../jobs/fake-age.js'

// AC-7: gerçek uygulama `outsideContext` olmadan; her rota, MCP aracı ve iş bir kez koşar, `no_authority` 0. Liste çalışan uygulamadan
// alınır: yetkisini bildirmeyen yeni bir uç burada kırılır. Gövdeler şemadan üretilir; doğrulamada dönen uç yazmaz ama sürülmüş olur.
let W: World
let dir: string
beforeAll(async () => {
  W = await buildWorld()
  dir = mkdtempSync(join(tmpdir(), 'tabtab-auth-'))
  // Dünya arşivli projeyle kurulur; yazma yolları koşsun diye geri açılır.
  const cur = await W.w.ceo('GET', `/projects/${W.A.code}`)
  const r = await W.w.ceoMatch('PATCH', `/projects/${W.A.code}`, cur.headers.etag as string, { status: 'active' })
  expect(r.statusCode, r.body).toBe(200)
}, 180_000)
afterAll(async () => {
  await W?.w.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

const refused = (): { no_authority: number; authority_misuse: number } => {
  const { counts } = asyncOf(W.w.env.db) as SqliteAsyncDb
  return { no_authority: counts.no_authority ?? 0, authority_misuse: counts.authority_misuse ?? 0 }
}
const NONE = { no_authority: 0, authority_misuse: 0 }

/** Kayıtlı rotalar; `onRoute` yalnız açılıştan önce takılabildiği için aynı kurulumlu ikinci bir uygulamadan okunur. */
async function routeKeys(): Promise<string[]> {
  const env = identityEnv()
  try {
    const keys = new Set<string>()
    env.app.addHook('onRoute', (r) => {
      for (const m of [r.method].flat()) if (m !== 'HEAD' && m !== 'OPTIONS') keys.add(routeKey(m, r.url))
    })
    await env.app.ready()
    return [...keys]
  } finally {
    await env.close()
  }
}

/** Oturumu, parolayı ya da yazmayı kapatan uçlar en sonda: öncekiler kimlikli koşsun. */
const LAST = /maintenance|logout|session|password|recovery|passkey|credential|system\/update/

describe('yetki bildirimi: rota, MCP aracı, iş', () => {
  it('her MCP aracı', async () => {
    await W.w.env.app.listen({ port: 0, host: '127.0.0.1' })
    const { port } = W.w.env.app.server.address() as AddressInfo
    const client = new Client({ name: 'test', version: '0.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${W.inA.token}` } } }))
    try {
      const { tools } = await client.listTools()
      expect(tools.length).toBe(MCP_TOOL_CATALOG.length)
      const ov = overrides(W)
      let n = 0
      for (const t of tools) {
        const args = gen(t.inputSchema, ov) as Record<string, unknown>
        if ('idempotencyKey' in (t.inputSchema.properties ?? {})) args.idempotencyKey = `authority-${++n}-abcdefgh`
        // Şema reddi istemcide hata olur: araç yine sürülmüştür.
        await client.callTool({ name: t.name, arguments: args }).catch(() => undefined)
        expect(refused(), t.name).toEqual(NONE)
      }
    } finally {
      await client.close()
    }
  }, 180_000)

  it('her iş', async () => {
    const { env } = W.w
    const deps: Required<StandardJobsDeps> = {
      dbPath: env.path,
      clock: env.clock,
      exec: runInline,
      audit: env.audit,
      backup: new BackupService({ dbPath: env.path, backupDir: join(dir, 'backups'), clock: env.clock, encryptor: new FakeAge(), exec: runInline }),
      anchorsDir: undefined,
      spoolDir: undefined,
      git: env.services.git,
      agentWork: env.services.agentWork,
      digest: { service: env.services.digest, ...env.config.digest },
    }
    const jobs = standardJobs(deps)
    const runner = new JobRunner({ db: asyncOf(env.db), clock: env.clock, domainClock: domainClock(env.clock), ids: ulidIdGen(() => env.clock.now().getTime()), logger: env.logs.logger, notifications: env.notifications, jobs })
    for (const j of jobs) {
      expect(await runner.runJob(j.name), j.name).not.toBeNull()
      expect(refused(), j.name).toEqual(NONE)
    }
  }, 180_000)

  it('her HTTP rotası, CEO oturumuyla ve kimliksiz', async () => {
    const keys = await routeKeys()
    expect(keys.length).toBeGreaterThan(250)
    keys.sort((a, b) => Number(LAST.test(a)) - Number(LAST.test(b)) || Number(!a.startsWith('GET ')) - Number(!b.startsWith('GET ')))
    const { env, session } = W.w
    const ov = overrides(W)
    let n = 0
    const fire = async (key: string, anonymous: boolean): Promise<void> => {
      const method = key.split(' ')[0] as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
      const url = urlFor(key, W)
      const id = /\/([0-9A-Za-z]{20,40})(?=[/:]|$)/.exec(url)?.[1] ?? W.ids.issue!
      const schema = bodySchema(key)
      const headers: Record<string, string> = { origin: env.config.origin, 'idempotency-key': `authority-route-${++n}`, 'if-match': formatEtag(id, 1) }
      if (!anonymous) Object.assign(headers, { cookie: `${env.config.sessionCookie.name}=${session.cookie}`, 'x-csrf-token': session.csrf })
      // `payloadAsStream`: olay akışı bitmeyen bir yanıttır; başlıklar gelince dönülür ve akış kapatılır.
      const res = await env.app.inject({
        method,
        url: `/api/v1${url}`,
        headers,
        payloadAsStream: true,
        ...(schema && method !== 'GET' && method !== 'DELETE' ? { payload: gen(schema, ov) as object } : {}),
      })
      res.stream().destroy()
      expect(refused(), `${key}${anonymous ? ' (kimliksiz)' : ''}`).toEqual(NONE)
    }
    for (const key of keys) await fire(key, true)
    for (const key of keys) await fire(key, false)
  }, 180_000)
})
