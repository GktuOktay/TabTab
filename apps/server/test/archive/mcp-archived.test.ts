import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AddressInfo } from 'node:net'
import { DIAGRAM } from '../b3/env.js'
import { TOOLS } from '../../src/mcp/tools/index.js'
import { call } from '../mcp/env.js'
import { ALL_SCOPES, buildWorld, type World } from './matrix-kit.js'
import { snapshot, diffSnap } from './matrix-kit.js'
import { seedClaim } from './seed.js'

// spec-0018 AC-5 (REQ-6, K-2) MCP ucu: arşivli projede her YAZMA aracı, belirteç kapsamındaki ajana isError + subcode project_archived
// ve satır değişikliği yok; kapsam dışı ajana bulunamadı. Tablo gerçek araç kataloğuna karşı denetlenir: yeni yazma aracı girdisiz kalırsa kırılır.

const PENPOT = 'http://127.0.0.1:8702'
const DETAIL = 'Project is archived; writes are closed until the CEO unarchives it.'
let W: World
const clients: Client[] = []
// Belirteç başına 30 yazma/dk sınırı var: her 10 araçta bir yeni ajan çifti (kapsamdaki + kapsam dışı) açılır; kilit satırı o ajana tohumlanır.
const pairs = new Map<number, { inC: Client; outC: Client; claim: string }>()
async function pairFor(i: number) {
  const g = Math.floor(i / 10)
  let p = pairs.get(g)
  if (!p) {
    const a = await W.w.agent(`ina${g}`, ALL_SCOPES, [W.A.code])
    const b = await W.w.agent(`outb${g}`, ALL_SCOPES, [W.B.code])
    // arşivlemenin bıraktığı kilit (forced/project_archived): satır var, etkin değil.
    p = { inC: await connect(a.token), outC: await connect(b.token), claim: seedClaim(W.w, W.ids.issue!, a.id, { at: '2026-12-01T00:00:00.000Z', reason: 'forced' }) }
    pairs.set(g, p)
  }
  return p
}
let n = 0
const k = (): string => `mcp-arch-key-${Date.now()}-${++n}-abcdef`

const rv = (table: string, id: string): number => (W.w.env.db.prepare(`SELECT version FROM ${table} WHERE id = ?`).get(id) as { version: number }).version

interface Ctx { A: string; ids: Record<string, string>; claim: string }
type Args = Record<string, unknown>

/** Araç adı -> arşivli A projesine karşı geçerli girdi. `idempotent`: servis bilerek idempotent (bırakılmış kilidi bırakmak) ve satır değiştirmez. */
const TABLE: Record<string, { args: (c: Ctx) => Args; idempotent?: true }> = {
  create_issue: { args: (c) => ({ projectId: c.A, title: 'yeni' }) },
  update_issue: { args: (c) => ({ id: c.ids.issue, ifRowVersion: rv('issue', c.ids.issue!), patch: { title: 'değişti' } }) },
  move_issue: { args: (c) => ({ id: c.ids.issue, ifRowVersion: rv('issue', c.ids.issue!), status: 'doing' }) },
  ask_question: { args: (c) => ({ projectId: c.A, title: 'soru' }) },
  withdraw_question: { args: (c) => ({ id: c.ids.question, ifRowVersion: rv('question', c.ids.question!), reason: 'vazgeçtim' }) },
  reply_to_question: { args: (c) => ({ id: c.ids.question, text: 'yanıt', idempotencyKey: k() }) },
  report_change_from_answer: { args: (c) => ({ id: c.ids.question, summary: 'değişti', idempotencyKey: k() }) },
  comment: { args: (c) => ({ recordType: 'issue', id: c.ids.issue, text: 'yorum' }) },
  request_approval: { args: (c) => ({ projectId: c.A, type: 'deploy', action: 'a', impact: 'i', reversible: true, evidence: ['e'], idempotencyKey: k() }) },
  create_spec_from_decision: { args: (c) => ({ decisionId: c.ids.decision, idempotencyKey: k() }) },
  revise_spec: { args: (c) => ({ id: c.ids.spec, ifRowVersion: rv('spec', c.ids.spec!), body: 'yeni gövde', note: 'not' }) },
  submit_spec: { args: (c) => ({ id: c.ids.spec, ifRowVersion: rv('spec', c.ids.spec!) }) },
  record_gate_result: { args: (c) => ({ specId: c.ids.spec, versionN: 1, gate: 'appsec', status: 'passed', findings: [] }) },
  close_finding: { args: (c) => ({ specId: c.ids.spec, findingId: c.ids.finding, note: 'kapandı' }) },
  request_git_action: { args: (c) => ({ projectId: c.A, kind: 'push', branch: 'main', idempotencyKey: k() }) },
  propose_document_change: { args: (c) => ({ idOrKey: c.ids.document, body: '# öneri' }) },
  propose_diagram_change: { args: (c) => ({ idOrKey: c.ids.diagram, body: DIAGRAM }) },
  answer_pin: { args: (c) => ({ idOrKey: c.ids.diagram, pinId: c.ids.pin, text: 'cevap' }) },
  create_requirement: { args: (c) => ({ projectId: c.A, title: 'gereksinim', idempotencyKey: k() }) },
  create_risk: { args: (c) => ({ projectId: c.A, title: 'risk', probability: 2, impact: 2, idempotencyKey: k() }) },
  create_delivery: { args: (c) => ({ projectId: c.A, title: 'teslim', idempotencyKey: k() }) },
  create_report: { args: (c) => ({ projectId: c.A, title: 'rapor', body: 'gövde', idempotencyKey: k() }) },
  create_document: { args: (c) => ({ projectId: c.A, title: 'belge', idempotencyKey: k() }) },
  create_expectation: { args: (c) => ({ projectId: c.A, title: 'beklenti', description: 'açıklama', idempotencyKey: k() }) },
  update_requirement: { args: (c) => ({ id: c.ids.requirement, ifRowVersion: rv('requirement', c.ids.requirement!), patch: { title: 'x2' } }) },
  update_risk: { args: (c) => ({ id: c.ids.risk, ifRowVersion: rv('risk', c.ids.risk!), patch: { title: 'x2' } }) },
  update_delivery: { args: (c) => ({ id: c.ids.delivery, ifRowVersion: rv('delivery', c.ids.delivery!), patch: { title: 'x2' } }) },
  claim_issue: { args: (c) => ({ issue: c.ids.issue }) },
  renew_claim: { args: (c) => ({ claimId: c.claim }) },
  release_claim: { args: (c) => ({ claimId: c.claim }), idempotent: true },
  attach_penpot_link: { args: (c) => ({ recordType: 'issue', recordId: c.ids.issue, url: `${PENPOT}/#/workspace?team-id=44444444-4444-4444-8444-444444444444&file-id=11111111-1111-4111-8111-111111111111&page-id=22222222-2222-4222-8222-222222222222` }) },
  save_work_summary: { args: (c) => ({ item: c.ids.issue, summary: 'özet' }) },
  create_project: { args: (c) => ({ anchorProjectId: c.A, code: 'NEWP', title: 'Yeni', startDate: '2026-01-01', targetDate: '2026-12-31', idempotencyKey: k() }) },
}
/** Proje kimliği almayan, arşivli bir projeye dokunmayan yazma araçları. */
const EXEMPT: Record<string, string> = { create_project_direct: 'yeni proje açar; mevcut (arşivli) projeye bağlı değil' }

async function connect(token: string): Promise<Client> {
  const c = new Client({ name: 'test', version: '0.0.0' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(W.w.env.app.server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  clients.push(c)
  return c
}

beforeAll(async () => {
  W = await buildWorld()
  // Penpot adresi kurulum adımından gelir: bağlantı aracı doğrulamadan önce arşiv denetimine ulaşsın.
  W.w.env.db.prepare("INSERT INTO setup_state (step_id, data_json, updated_at) VALUES ('penpot', ?, '2026-12-01T00:00:00.000Z')").run(JSON.stringify({ penpotUrl: PENPOT }))
  await W.w.env.app.listen({ port: 0, host: '127.0.0.1' })
}, 120_000)
afterAll(async () => {
  await Promise.allSettled(clients.map((c) => c.close()))
  await W?.w.close()
})

describe('AC-5 MCP: arşivli projede yazma araçları', () => {
  it('katalogdaki her yazma aracının tablo girdisi (ya da gerekçeli muafiyeti) var; tabloda hayalet araç yok', () => {
    const writes = TOOLS.filter((t) => t.write).map((t) => t.name)
    expect(writes.filter((x) => !(x in TABLE) && !(x in EXEMPT)), 'tablosuz yazma aracı').toEqual([])
    expect(Object.keys(TABLE).filter((x) => !writes.includes(x)), 'katalogda olmayan tablo satırı').toEqual([])
    for (const [x, why] of Object.entries(EXEMPT)) expect([x, writes.includes(x), why.length > 10]).toEqual([x, true, true])
  })

  const names = Object.keys(TABLE)
  it.each(names.map((x, i) => [x, i] as const))('%s', async (name, i) => {
    const { inC, outC, claim } = await pairFor(i)
    // Kapı araçları da arşiv denetimine ulaşsın: kapı kapsamları satıra doğrudan yazılır (spec-0040).
    W.w.env.db.prepare("UPDATE agent_token SET scopes = json_insert(scopes, '$[#]', 'gate:appsec', '$[#]', 'gate:spec-critic', '$[#]', 'gate:architecture-board') WHERE scopes NOT LIKE '%gate:%'").run()
    const ctx: Ctx = { A: W.A.id, ids: W.ids, claim }
    const def = TOOLS.find((t) => t.name === name)!
    const hasIdem = 'idempotencyKey' in (def.input as unknown as { shape: Record<string, unknown> }).shape
    const args = { ...(hasIdem ? { idempotencyKey: k() } : {}), ...TABLE[name]!.args(ctx) }
    const before = snapshot(W.w)
    const inA = await call(inC, name, args)
    const after = snapshot(W.w)
    if (TABLE[name]!.idempotent) {
      expect(inA.isError, `${name} ${inA.text}`).toBe(false)
      expect(diffSnap(before, after).filter((d) => !d.startsWith('audit_event'))).toEqual([])
    } else {
      expect([inA.isError, inA.s.code, inA.s.subcode], `${name}: ${inA.text}`).toEqual([true, 'rule_violation', 'project_archived'])
      expect(inA.s.status).toBe(409)
      expect(inA.text).toContain(DETAIL)
      expect(diffSnap(before, after).filter((d) => !/^(audit_event|audit_chain|idempotency)/.test(d)), `${name} satır değişti`).toEqual([])
    }
    const out = await call(outC, name, args)
    expect([out.isError, out.s.code], `${name} kapsam dışı: ${out.text}`).toEqual([true, 'not_found'])
    expect(diffSnap(after, snapshot(W.w)).filter((d) => !/^(audit_event|audit_chain|idempotency)/.test(d))).toEqual([])
  })

  it('spec-0043: update_issue addDependsOn arşivli projede ilişki yazmaz', async () => {
    const { inC } = await pairFor(names.length + 10)
    const target = W.ids.issue2!
    const before = snapshot(W.w)
    const r = await call(inC, 'update_issue', { id: W.ids.issue, ifRowVersion: rv('issue', W.ids.issue!), patch: { addDependsOn: [target] } })
    expect([r.isError, r.s.subcode], r.text).toEqual([true, 'project_archived'])
    expect(diffSnap(before, snapshot(W.w)).filter((d) => !/^(audit_event|audit_chain|idempotency)/.test(d))).toEqual([])
  })
})
