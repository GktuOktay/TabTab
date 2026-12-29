import { Agent, request, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { until } from '../db/testdb.js'
import { workEnv, type WorkEnv } from '../work/env.js'

// spec-0039 CB-2, CB-3: gerçek dinleyen sunucuda ajan bağlantı testi akışı ve kapanış.

let w: WorkEnv
const agent = new Agent({ keepAlive: true })
afterEach(async () => {
  vi.restoreAllMocks()
  agent.destroy()
  await w.close()
})

/** Dinleyen sunucu ve henüz kullanılmamış bir token için akış adresi. */
async function setup() {
  w = await workEnv()
  const { tokenId } = await w.agent('dev', ['read'])
  await w.env.app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = w.env.app.server.address() as AddressInfo
  return { url: `http://127.0.0.1:${port}/api/v1/setup/agent-test?tokenId=${tokenId}`, headers: { cookie: `__Host-tt_sid=${w.session.cookie}` } }
}

function open({ url, headers }: { url: string; headers: Record<string, string> }) {
  let body = ''
  const response = new Promise<IncomingMessage>((resolve, reject) => {
    request(url, { agent, headers }, resolve).on('error', reject).end()
  })
  // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
  const ended = response.then((res) => new Promise<string>((resolve) => {
    res.setEncoding('utf8').on('data', (c: string) => (body += c)).on('end', () => resolve(body))
  }))
  return { ended, received: () => body }
}

/** Kapanışı başlatır; `ms` kapanış bitince dolar. */
function closeApp() {
  // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
  const state = { ms: -1, done: Promise.resolve() }
  const start = Date.now()
  // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
  state.done = w.env.app.close().then(() => { state.ms = Date.now() - start })
  return state
}

describe('ajan bağlantı testi: kapanış', () => {
  it('açık akış biter ve kapanış 5 sn içinde tamamlanır', async () => {
    const stream = open(await setup())
    await until(() => stream.received().includes('event: ready'), 4_000)
    const closing = closeApp()
    await until(() => closing.ms >= 0, 5_000)
    expect(await stream.ended).toContain('event: ready')
    expect(closing.ms).toBeLessThan(5_000)
  }, 20_000)

  it('kapanış başladıktan sonra açılan akış biter ve kapanış 5 sn içinde tamamlanır', async () => {
    const target = await setup()
    const service = w.env.services.setup
    const real = service.tokenFirstUse.bind(service)
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let held = false
    // İstek ilk token okumasında bekletilir; sunucu dinlemeyi bıraktığında `preClose` bitmiştir.
    vi.spyOn(service, 'tokenFirstUse').mockImplementationOnce(async (id) => {
      held = true
      await gate
      return real(id)
    })
    const stream = open(target)
    await until(() => held, 4_000)
    const closing = closeApp()
    await until(() => !w.env.app.server.listening, 4_000)
    release()
    await until(() => closing.ms >= 0, 5_000)
    expect(await stream.ended).toContain('event: ready')
    expect(closing.ms).toBeLessThan(5_000)
  }, 20_000)
})
