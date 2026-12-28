import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { registerTools, type Registrar, type ToolDef } from './registry.js'
import { TOOLS } from './tools/index.js'

/** İstek başına sunucu (durumsuz mod, §9.1): Principal kapanışa gömülür, istekler arası durum yoktur. */
export function createMcpServer(r: Registrar, version: string, tools: readonly ToolDef[] = TOOLS): McpServer {
  const server = new McpServer({ name: 'tabtab', version }, { capabilities: { tools: {} } })
  registerTools(server, tools, r)
  return server
}
