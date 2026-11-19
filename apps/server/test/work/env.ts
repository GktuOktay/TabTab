import { expect } from 'vitest'
import type { LightMyRequestResponse } from 'fastify'
import { identityEnv, type Env, type Session } from '../auth/env.js'
import type { FakeAuthenticator } from '../auth/fake-authenticator.js'

// Çekirdek kaynak testleri için ortak kurulum: gerçek SQLite + `inject` + CEO oturumu + ajan token'ları.

export interface Agent {
  id: string
  tokenId: string
  token: string
  req(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, o?: { body?: unknown; headers?: Record<string, string> }): Promise<LightMyRequestResponse>
}

export interface WorkEnv {
  env: Env
  auth: FakeAuthenticator
  session: Session
  /** CEO isteği (oturum + CSRF + Origin). */
  ceo(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, o?: { body?: unknown; headers?: Record<string, string> }): Promise<LightMyRequestResponse>
  /** CEO yazma isteği, `If-Match` ile. */
  ceoMatch(method: 'POST' | 'PATCH' | 'DELETE', path: string, etag: string, body?: unknown): Promise<LightMyRequestResponse>
  agent(id: string, scopes: string[], projects?: string[], ttlDays?: number): Promise<Agent>
  project(code?: string, over?: Record<string, unknown>): Promise<Project>
  issue(projectId: string, over?: Record<string, unknown>): Promise<Issue>
  close(): Promise<void>
}

export type Project = { id: string; key: string; rowVersion: number; states: Array<{ id: string; slug: string }>; labels: Array<{ id: string; name: string }>; phases: Array<{ id: string }>; activePhaseId: string }
export type Issue = { id: string; key: string; rowVersion: number; status: string; stateId: string; blockedBy?: string[]; blockedBySpecId?: string | null; parentId: string | null }

export const body = <T = Record<string, any>>(r: LightMyRequestResponse): T => r.json() as T // eslint-disable-line @typescript-eslint/no-explicit-any
export const problem = (r: LightMyRequestResponse) => r.json() as { code: string; status: number; subcode?: string; errors?: Array<{ path: string; message: string }> }

export const D1 = { startDate: '2026-01-01', targetDate: '2026-12-31' }

export async function workEnv(configOver: Record<string, string> = {}, extra: Parameters<typeof identityEnv>[1] = {}): Promise<WorkEnv> {
  const env = identityEnv(configOver, extra)
  await env.seedAdmin()
  const { auth, session } = await env.enroll()
  const ceo: WorkEnv['ceo'] = (method, path, o = {}) => env.req(method, path, { session, ...(o.body !== undefined ? { body: o.body } : {}), ...(o.headers ? { headers: o.headers } : {}) })
  const w: WorkEnv = {
    env,
    auth,
    session,
    ceo,
    ceoMatch: (method, path, etag, b) => ceo(method, path, { headers: { 'if-match': etag }, ...(b !== undefined ? { body: b } : {}) }),
    async agent(id, scopes, projects = ['*'], ttlDays = 14) {
      expect((await env.req('POST', '/agents', { session, body: { id, displayName: id } })).statusCode).toBe(201)
      const grant = { scopes, projects, ttlDays }
      const s = await env.signed(session, auth, { subjectType: 'token', subjectId: id, bind: grant })
      const r = await env.req('POST', `/agents/${id}/tokens`, { session, body: { ...grant, ...s } })
      expect(r.statusCode).toBe(201)
      const { tokenId, token } = body<{ tokenId: string; token: string }>(r)
      return { id, tokenId, token, req: (method, path, o = {}) => env.req(method, path, { headers: { authorization: `Bearer ${token}`, ...(o.headers ?? {}) }, ...(o.body !== undefined ? { body: o.body } : {}) }) }
    },
    async project(code = 'SR', over = {}) {
      const r = await ceo('POST', '/projects', { body: { code, title: `Proje ${code}`, ...D1, ...over } })
      expect(r.statusCode, r.body).toBe(201)
      return body<Project>(r)
    },
    async issue(projectId, over = {}) {
      const r = await ceo('POST', '/issues', { body: { projectId, title: 'İş', ...over } })
      expect(r.statusCode, r.body).toBe(201)
      return body<Issue>(r)
    },
    close: () => env.close(),
  }
  return w
}

export const etagOf = (r: LightMyRequestResponse): string => {
  const e = r.headers.etag
  if (typeof e !== 'string') throw new Error(`ETag yok (durum ${r.statusCode})`)
  return e
}

export const idemKey = (() => {
  let n = 0
  return (): string => `key-${Date.now()}-${++n}-abcdefgh`
})()
