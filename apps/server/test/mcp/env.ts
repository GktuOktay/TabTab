import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { workEnv, type WorkEnv } from '../work/env.js'

// MCP uçtan uca ortamı: gerçek dinleyen Fastify (geçici port) + SDK istemcisi.
export interface McpEnv extends WorkEnv {
  url: string
  port: number
  /** SDK istemcisi (bağlı); `close` ile kapanır. */
  client(token: string, headers?: Record<string, string>): Promise<Client>
  /** Ham POST (`tools/call` vb.). */
  raw(headers: Record<string, string>, body?: unknown): Promise<Response>
}

export async function mcpEnv(): Promise<McpEnv> {
  const w = await workEnv()
  await w.env.app.listen({ port: 0, host: '127.0.0.1' })
  const port = (w.env.app.server.address() as AddressInfo).port
  const url = `http://127.0.0.1:${port}/mcp`
  const clients: Client[] = []
  return {
    ...w,
    url,
    port,
    async client(token, headers = {}) {
      const c = new Client({ name: 'test', version: '0.0.0' })
      await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}`, ...headers } } }))
      clients.push(c)
      return c
    },
    raw: (headers, body = { jsonrpc: '2.0', id: 1, method: 'tools/list' }) =>
      fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) }),
    close: async () => {
      await Promise.allSettled(clients.map((c) => c.close()))
      await w.close()
    },
  }
}
