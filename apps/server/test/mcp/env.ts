import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { recEnv, type RecEnv } from '../records/env.js'

// MCP uçtan uca ortamı: gerçek dinleyen Fastify (geçici port) + SDK istemcisi.
export interface McpEnv extends RecEnv {
  url: string
  port: number
  /** SDK istemcisi (bağlı); `close` ile kapanır. */
  client(token: string, headers?: Record<string, string>): Promise<Client>
  /** Ham POST (`tools/call` vb.). */
  raw(headers: Record<string, string>, body?: unknown): Promise<Response>
}

export async function mcpEnv(configOver: Record<string, string> = {}, extra: Parameters<typeof recEnv>[1] = {}): Promise<McpEnv> {
  const w = await recEnv(configOver, extra)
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

export interface Called {
  isError: boolean
  s: Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  text: string
  meta: Record<string, unknown>
}

/** Araç çağrısı: SDK istemcisi hata fırlatırsa (şema reddi) `isError` olarak döner. */
export async function call(c: Client, name: string, args: Record<string, unknown> = {}): Promise<Called> {
  const r = (await c.callTool({ name, arguments: args }).catch((e: unknown) => ({ isError: true, content: [{ type: 'text', text: String(e) }] }))) as {
    isError?: boolean
    structuredContent?: Record<string, unknown>
    content?: Array<{ text?: string }>
    _meta?: Record<string, unknown>
  }
  return { isError: r.isError === true, s: r.structuredContent ?? {}, text: r.content?.[0]?.text ?? '', meta: r._meta ?? {} }
}

export const ALL_SCOPES = ['read', 'write:issues', 'write:questions', 'write:specs', 'write:comments', 'write:docs', 'write:approvals', 'gate:spec-critic', 'gate:appsec', 'gate:architecture-board']

let n = 0
/** Benzersiz Idempotency anahtarı (8-128 yazdırılabilir ASCII). */
export const idem = (): string => `mcp-key-${Date.now()}-${++n}-xyz`
