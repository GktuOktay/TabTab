import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

// MCP SDK istemcisi (Streamable HTTP). Başlık `headersHelper` çıktısına eşdeğerdir: `{"Authorization":"Bearer <token>"}`.
export async function mcpClient(origin: string, token: string): Promise<Client> {
  const url = new URL('/mcp', origin.replace('localhost', '127.0.0.1'))
  const c = new Client({ name: 'tabtab-e2e', version: '0.0.0' })
  await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  return c
}

export interface Called {
  isError: boolean
  s: Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  text: string
}

export async function callTool(c: Client, name: string, args: Record<string, unknown> = {}): Promise<Called> {
  const r = (await c.callTool({ name, arguments: args }).catch((e: unknown) => ({ isError: true, content: [{ type: 'text', text: String(e) }] }))) as {
    isError?: boolean
    structuredContent?: Record<string, unknown>
    content?: Array<{ text?: string }>
  }
  return { isError: r.isError === true, s: r.structuredContent ?? {}, text: r.content?.[0]?.text ?? '' }
}

let n = 0
/** Benzersiz Idempotency anahtarı (8-128 yazdırılabilir ASCII). */
export const idem = (): string => `e2e-key-${Date.now()}-${++n}-xyz`

/** `/mcp` ham POST (Node tarafı; başlıkları tamamen biz belirleriz). */
export const mcpRaw = (origin: string, headers: Record<string, string>) =>
  fetch(new URL('/mcp', origin.replace('localhost', '127.0.0.1')), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
