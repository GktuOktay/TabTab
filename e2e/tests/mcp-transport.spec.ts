import { test, expect } from '../support/fixtures.js'
import { mcpRaw } from '../support/mcp.js'

// KA-21: `/mcp` çerezle Bearer'sız 401, çerez+Bearer 400 ambiguous_auth, yabancı Origin 403.
// (LAN kaynaklı 403 Caddy/pf katmanıdır: bu E2E'nin kapsamı dışında, host betiği; MCP modülünde DB importu yokluğu sunucu birim testinde.)
test('KA-21: MCP çerezle ve yanlış Origin ile reddedilir', async ({ ceoPage, api, origin }) => {
  const asker = await api.agent(`transport-${Date.now() % 100000}`, ['read'])
  const bearer = { authorization: `Bearer ${asker.token}` }
  const cookies = await ceoPage.context().cookies(origin)
  const session = cookies.find((c) => c.httpOnly)
  expect(session, 'oturum çerezi').toBeTruthy()
  const cookie = `${session!.name}=${session!.value}`

  // Tarayıcıdan (çerez otomatik gider, Origin = uygulama origin'i): Bearer yoksa 401.
  const fromBrowser = await ceoPage.evaluate(async () => {
    const r = await fetch('/mcp', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
    return { status: r.status, www: r.headers.get('www-authenticate') }
  })
  expect(fromBrowser).toEqual({ status: 401, www: 'Bearer' })

  // Node: çerez tek başına 401, çerez + Bearer 400 ambiguous_auth.
  expect((await mcpRaw(origin, { cookie })).status).toBe(401)
  const both = await mcpRaw(origin, { cookie, ...bearer })
  expect(both.status).toBe(400)
  expect(((await both.json()) as { code: string }).code).toBe('ambiguous_auth')

  // Yabancı Origin 403 (geçerli Bearer olsa da); doğru Origin geçer; Bearer tek başına geçer.
  expect((await mcpRaw(origin, { ...bearer, origin: 'https://evil.example' })).status).toBe(403)
  expect((await mcpRaw(origin, { ...bearer, origin: 'http://127.0.0.1:1234' })).status).toBe(403)
  expect((await mcpRaw(origin, { ...bearer, origin })).status).toBe(200)
  expect((await mcpRaw(origin, bearer)).status).toBe(200)
})
