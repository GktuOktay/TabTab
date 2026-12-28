import type { ToolDef } from './registry.js'
import { TOOLS } from './tools/index.js'

// spec-0034 §3: yalın set, `/mcp/desk`'in sunduğu araçlar. Tek tanım yeri. Güvenlik sınırı değildir: aynı token `/mcp`'yi de açar.
export const DESK_TOOL_NAMES: readonly string[] = [
  // okuma
  'get_answers_since', 'ack_answers', 'list_available_work', 'get_issue', 'get_work_summary', 'get_spec', 'get_decision', 'get_question', 'get_approval', 'list_deliveries', 'read_document', 'search_records',
  // yazma
  'ask_question', 'reply_to_question', 'create_issue', 'move_issue', 'update_issue', 'comment', 'claim_issue', 'renew_claim', 'release_claim', 'create_spec_from_decision', 'revise_spec', 'submit_spec', 'record_gate_result', 'close_finding', 'create_delivery', 'update_delivery', 'create_report', 'request_approval', 'request_git_action', 'save_work_summary',
]

/** Yalın setin araç tanımları; karşılığı olmayan ad açılışta hata verir. */
export function deskTools(tools: readonly ToolDef[] = TOOLS): readonly ToolDef[] {
  return DESK_TOOL_NAMES.map((name) => {
    const def = tools.find((t) => t.name === name)
    if (!def) throw new Error(`desk tool not found: ${name}`)
    return def
  })
}
