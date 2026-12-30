import { expect } from 'vitest'
import { body, etagOf, idemKey, workEnv, type Agent, type Project, type WorkEnv } from '../work/env.js'

// T-18..T-21 contract testleri için ortak kurulum: soru → karar → spec akışı, kapı ajanları, imza yardımcıları.

export { body, etagOf, idemKey }
/** `agency-gate` sonucunun zorunlu rapor özeti. */
export const REPORT = 'a'.repeat(64)
export type { Agent, Project, WorkEnv }

export interface Rec {
  id: string
  key: string
  rowVersion: number
  [k: string]: any // eslint-disable-line @typescript-eslint/no-explicit-any
}

export type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export interface RecEnv extends WorkEnv {
  /** Sorudan kabul edilmiş karar (CEO + WebAuthn). */
  decision(projectId: string): Promise<Rec>
  /** Karardan spec (taslak). */
  spec(projectId: string, lane?: 1 | 2 | 3, over?: Json): Promise<{ spec: Json; etag: string }>
  /** `/sign/options` + assertion. */
  signedFor(subject: { subjectType: string; subjectId: string; versionN?: number; bind?: unknown }): Promise<{ nonce: string; assertion: unknown }>
  /** Spec'i imzalar (CEO). Güncel ETag ve sürümle. */
  sign(specId: string): Promise<import('fastify').LightMyRequestResponse>
  /** Spec'i `review`'a (lane 2 ve 3) ya da `awaiting_signature`'a (lane 1) gönderir. */
  submit(specId: string): Promise<import('fastify').LightMyRequestResponse>
  /** Kapı ajanı (spec yazarından farklı token): kapıyı `passed` yapar. */
  gate(agent: Agent, specId: string, gate: string, n?: number, status?: 'passed' | 'failed', findings?: Array<{ severity: string; text: string }>): Promise<import('fastify').LightMyRequestResponse>
  /** Güncel spec (GET) ve ETag. */
  getSpec(specId: string): Promise<{ spec: Json; etag: string }>
  count(table: string, where?: string, ...args: unknown[]): number
  /** API'nin vermediği kapsamlı token: satır doğrudan yazılır (spec-0040 REQ-7..10). */
  legacyAgent(id: string, scopes: string[]): Promise<Agent>
}

export async function recEnv(configOver: Record<string, string> = {}, extra: Parameters<typeof workEnv>[1] = {}): Promise<RecEnv> {
  const w = (await workEnv(configOver, extra)) as RecEnv
  const ceo = w.ceo
  w.count = (table, where = '1=1', ...args) => (w.env.db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE ${where}`).get(...args) as { c: number }).c

  w.legacyAgent = async (id, scopes) => {
    const a = await w.agent(id, ['read'], ['*'], 365)
    w.env.db.prepare('UPDATE agent_token SET scopes = ? WHERE id = ?').run(JSON.stringify(scopes), a.tokenId)
    return a
  }

  w.signedFor = (subject) => w.env.signed(w.session, w.auth, subject)

  w.decision = async (projectId) => {
    const q = body<Rec>(await ceo('POST', '/questions', { body: { projectId, title: 'Hangi veritabanı?', body: 'Bağlam', options: [{ label: 'SQLite', pros: 'basit', cons: 'tek yazıcı' }, { label: 'PostgreSQL', pros: 'ölçek', cons: 'işletme' }] } }))
    const detail = await ceo('GET', `/questions/${q.id}`)
    const opts = body<Json>(detail).options as Array<{ id: string }>
    const ans = await w.ceoMatch('POST', `/questions/${q.id}/answer`, etagOf(detail), { optionId: opts[0]!.id, comment: 'tamam' })
    expect(ans.statusCode, ans.body).toBe(200)
    const dec = await w.ceoMatch('POST', `/questions/${q.id}:to-decision`, etagOf(ans))
    expect(dec.statusCode, dec.body).toBe(201)
    const d = body<Rec>(dec)
    const chosen = (d.options as Array<{ id: string }>)[0]!.id
    const s = await w.signedFor({ subjectType: 'decision', subjectId: d.id, bind: { action: 'accept', optionId: chosen } })
    const acc = await w.ceoMatch('POST', `/decisions/${d.id}:accept`, etagOf(dec), { optionId: chosen, ...s })
    expect(acc.statusCode, acc.body).toBe(200)
    return body<Rec>(acc)
  }

  w.spec = async (projectId, lane = 2, over = {}) => {
    const d = await w.decision(projectId)
    const r = await ceo('POST', `/decisions/${d.id}:create-spec`, { body: { lane, ...over } })
    expect(r.statusCode, r.body).toBe(201)
    return { spec: body<Json>(r), etag: etagOf(r) }
  }

  w.getSpec = async (id) => {
    const r = await ceo('GET', `/specs/${id}`)
    expect(r.statusCode, r.body).toBe(200)
    return { spec: body<Json>(r), etag: etagOf(r) }
  }

  w.submit = async (id) => {
    const { etag } = await w.getSpec(id)
    return w.ceoMatch('POST', `/specs/${id}:submit`, etag)
  }

  w.gate = (agent, specId, gate, n = 1, status = 'passed', findings) =>
    agent.req('PUT', `/specs/${specId}/versions/${n}/gates/${gate}`, { body: { status, ...(findings ? { findings } : {}), ...(agent.id === 'agency-gate' ? { reportSha256: REPORT } : {}) } })

  w.sign = async (specId) => {
    const { spec, etag } = await w.getSpec(specId)
    const s = await w.signedFor({ subjectType: 'spec', subjectId: specId, versionN: spec.versionN })
    return w.ceoMatch('POST', `/specs/${specId}/sign`, etag, { versionN: spec.versionN, bodyHash: spec.bodyHash, ...s })
  }

  return w
}
