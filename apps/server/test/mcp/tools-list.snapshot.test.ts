import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, mcpEnv, type McpEnv } from './env.js'

// KA-12 (tools/list anlık görüntüsü, §9.2 "bilerek olmayan araçlar"): CEO eylemleri araç listesinde yoktur.
let m: McpEnv
afterEach(async () => m?.close())

// §9.2 + §20.14 araç kümesi (B1) + spec-0005 `reply_to_question`. Yeni araç eklemek bu listeyi bilerek değiştirmeyi gerektirir.
const EXPECTED = [
  'ack_answers',
  'answer_pin',
  'ask_question',
  'claim_issue',
  'close_finding',
  'comment',
  'create_issue',
  'create_spec_from_decision',
  'get_answers_since',
  'get_approval',
  'get_approval_policy',
  'get_context',
  'get_decision',
  'get_issue',
  'get_my_audit',
  'get_project',
  'get_question',
  'get_spec',
  'get_work_summary',
  'list_available_work',
  'list_commits',
  'list_cycles_modules',
  'list_decisions',
  'list_diagrams',
  'list_documents',
  'list_expectations',
  'list_issues',
  'list_notifications',
  'list_projects',
  'move_issue',
  'propose_diagram_change',
  'propose_document_change',
  'read_diagram',
  'read_document',
  'record_gate_result',
  'reply_to_question',
  'release_claim',
  'report_change_from_answer', // WP-12: "cevabınla değiştirdim"
  'renew_claim',
  'request_approval',
  'request_git_action',
  'revise_spec',
  'save_work_summary',
  'search_records',
  'submit_spec',
  'update_issue',
  'withdraw_question',
  // WP-3 planlama araçları (okuma + ajanın açabildiği ister/risk/teslim/rapor)
  'create_delivery',
  'create_report',
  'create_requirement',
  'create_risk',
  'update_requirement',
  'update_risk',
  'update_delivery',
  'get_goal',
  'list_deliveries',
  'list_phases',
  'list_reports',
  'list_requirements',
  'list_risks',
  'list_work_packages',
  'read_report',
  // WP-9 Penpot
  'attach_penpot_link',
  'list_penpot_links',
  // WP-19 (F-85): sözlük
  'list_glossary',
  // Ajan çalışma kılavuzu
  // WP-10 (F-29): proje isteği (onaylı), belge taslağı, beklenen
  'create_project',
  'create_project_direct',
  'create_document',
  'create_expectation',
].sort()

const WRITE = ['answer_pin', 'ask_question', 'close_finding', 'comment', 'create_issue', 'create_spec_from_decision', 'move_issue', 'propose_diagram_change', 'propose_document_change', 'record_gate_result', 'reply_to_question', 'request_approval', 'request_git_action', 'revise_spec', 'submit_spec', 'update_issue', 'withdraw_question', 'create_delivery', 'create_report', 'create_requirement', 'create_risk', 'update_requirement', 'update_risk', 'update_delivery', 'claim_issue', 'release_claim', 'renew_claim', 'attach_penpot_link', 'save_work_summary', 'report_change_from_answer', 'create_project', 'create_project_direct', 'create_document', 'create_expectation']

// CEO eylemleri ve bilerek olmayan araçlar (§9.2): hiçbir ad, ne tam ne de eylem kökü olarak, listede bulunmaz.
const FORBIDDEN_WORDS = ['answer_question', 'sign', 'approve', 'decide', 'accept', 'supersede', 'reject', 'request_change', 'complete_expectation', 'delete', 'update_project', 'token', 'mark_read', 'mark_notification', 'set_visibility', 'set_lane', 'convert', 'to_decision', 'archive']

describe('KA-12: tools/list', () => {
  it('araç kümesi tam §9.2 listesidir; CEO eylemi yok', async () => {
    m = await mcpEnv()
    const a = await m.agent('all', ALL_SCOPES)
    const { tools } = await (await m.client(a.token)).listTools()
    const names = tools.map((t) => t.name).sort()
    expect(names).toEqual(EXPECTED)
    for (const n of names) for (const w of FORBIDDEN_WORDS) expect(n.includes(w), `${n} ~ ${w}`).toBe(false)
  })

  it('her aracın JSON Schema girdi/çıktısı var; yazma araçları readOnlyHint=false, okuma araçları true; serbest metin döndürenler untrusted uyarısı taşır', async () => {
    m = await mcpEnv()
    const a = await m.agent('all', ALL_SCOPES)
    const { tools } = await (await m.client(a.token)).listTools()
    for (const t of tools) {
      expect(t.inputSchema.type, t.name).toBe('object')
      expect(t.outputSchema?.type, t.name).toBe('object')
      expect(t.annotations?.readOnlyHint, t.name).toBe(!WRITE.includes(t.name))
    }
    for (const n of ['get_issue', 'get_project', 'get_question', 'get_decision', 'get_spec', 'get_context', 'get_answers_since', 'list_documents', 'list_diagrams', 'read_document', 'read_diagram', 'search_records', 'list_expectations', 'list_notifications', 'list_projects', 'list_issues', 'list_decisions', 'list_cycles_modules', 'list_phases', 'list_work_packages', 'get_goal', 'list_requirements', 'list_risks', 'list_deliveries', 'list_reports', 'read_report']) {
      expect(tools.find((t) => t.name === n)!.description, n).toMatch(/untrusted/)
    }
  })

  it('oluşturma araçlarında idempotencyKey zorunlu; update_issue yaması status/stateId taşımaz', async () => {
    m = await mcpEnv()
    const a = await m.agent('all', ALL_SCOPES)
    const { tools } = await (await m.client(a.token)).listTools()
    for (const n of ['create_issue', 'create_requirement', 'create_risk', 'create_delivery', 'create_report', 'ask_question', 'reply_to_question', 'report_change_from_answer', 'request_approval', 'request_git_action', 'create_project', 'create_project_direct', 'create_document', 'create_expectation']) expect((tools.find((t) => t.name === n)!.inputSchema.required ?? []) as string[], n).toContain('idempotencyKey')
    const patch = (tools.find((t) => t.name === 'update_issue')!.inputSchema.properties as Record<string, { properties: Record<string, unknown> }>).patch!
    expect(Object.keys(patch.properties)).not.toContain('status')
    expect(Object.keys(patch.properties)).not.toContain('stateId')
    expect(Object.keys(patch.properties)).toEqual(expect.arrayContaining(['assignee', 'due', 'estimate']))
  })

  it('spec-0044: queuedAt yalnız yedi araçta, isteğe bağlı ve açıklamasız', async () => {
    m = await mcpEnv()
    const a = await m.agent('all', ALL_SCOPES)
    const { tools } = await (await m.client(a.token)).listTools()
    const withField = tools.filter((t) => 'queuedAt' in (t.inputSchema.properties ?? {}))
    expect(withField.map((t) => t.name).sort()).toEqual(['ask_question', 'comment', 'create_delivery', 'create_issue', 'create_report', 'create_risk', 'save_work_summary'])
    for (const t of withField) {
      expect([t.name, t.inputSchema.properties!.queuedAt]).toEqual([t.name, { type: 'string', maxLength: 30 }])
      expect([t.name, (t.inputSchema.required ?? []).includes('queuedAt')]).toEqual([t.name, false])
    }
  })
})
