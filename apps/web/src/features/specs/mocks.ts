import { create } from 'zustand'
import { useMemo } from 'react'
import { useStore } from '../../mocks/store'
import { visibleRecords } from '../../mocks/selectors'
import type { Comment, Doc, Issue, Spec } from '../../mocks/types'
import { parseBlocks } from './md'

/* ---------- yerel (özellik içi) durum: yalnız bu ekrana özgü iz (paragraf yorumu, başlayan görevler). İmza anı metni store'da (`spec.signature.body`). ---------- */

interface SpecsLocal {
  /** specId → blok sırası → yorumlar. */
  paraComments: Record<string, Record<number, Comment[]>>
  /** specId → imzayla Yapılacak'a geçen görev id'leri. */
  startedTasks: Record<string, string[]>
  addParaComment: (specId: string, index: number, c: Comment) => void
  setStarted: (specId: string, ids: string[]) => void
  reset: () => void
}

const seedComments = (): Record<string, Record<number, Comment[]>> => ({
  'spec-0004': {
    3: [{ id: 'pc1', author: 'appsec', text: 'Proxy izin listesi yalnız GET /containers ve exec için açık; liste sürümlü tutulsun.', at: new Date(Date.now() - 50 * 60_000).toISOString() }],
  },
})

const initial = () => ({
  paraComments: seedComments(),
  startedTasks: {} as Record<string, string[]>,
})

export const useSpecsLocal = create<SpecsLocal>()((set) => ({
  ...initial(),
  addParaComment: (specId, index, c) =>
    set((s) => ({ paraComments: { ...s.paraComments, [specId]: { ...s.paraComments[specId], [index]: [...(s.paraComments[specId]?.[index] ?? []), c] } } })),
  setStarted: (specId, ids) => set((s) => ({ startedTasks: { ...s.startedTasks, [specId]: ids } })),
  reset: () => set(initial()),
}))

/* ---------- spec yardımcıları ---------- */

export const SPEC_STATUS: Record<Spec['status'], { label: string; tone: 'def' | 'prog' | 'done' | 'warn' | 'err' | 'q' }> = {
  draft: { label: 'Taslak', tone: 'def' },
  review: { label: 'Kapı incelemesinde', tone: 'prog' },
  awaiting_signature: { label: 'İmza bekliyor', tone: 'warn' },
  signed: { label: 'İmzalandı', tone: 'done' },
  changes_requested: { label: 'Değişiklik istendi', tone: 'q' },
  rejected: { label: 'Reddedildi', tone: 'err' },
}

export const SPEC_STEPS = ['Taslak', 'Kapı incelemeleri', 'İmza bekliyor', 'İmzalandı'] as const

/** Durum → aşama sırası (0-3); değişiklik istendi/reddedildi aşama dışı (-1). */
export function specStep(status: Spec['status']): number {
  return { draft: 0, review: 1, awaiting_signature: 2, signed: 3, changes_requested: -1, rejected: -1 }[status]
}

export const GATE_LABEL = { 'spec-critic': 'spec-critic', appsec: 'appsec', 'architecture-board': 'architecture-board' } as const
export const GATE_STATUS: Record<string, { label: string; tone: 'def' | 'prog' | 'done' | 'warn' | 'err' }> = {
  pending: { label: 'Bekliyor', tone: 'prog' },
  passed: { label: 'Geçti', tone: 'done' },
  failed: { label: 'Kaldı', tone: 'err' },
  na: { label: 'Gerekmiyor', tone: 'def' },
}
export const SEVERITY: Record<string, { label: string; tone: 'def' | 'warn' | 'err' }> = {
  low: { label: 'Düşük', tone: 'def' },
  medium: { label: 'Orta', tone: 'warn' },
  high: { label: 'Yüksek', tone: 'err' },
}

/** Sürüm metni: geçmiş sürümler güncel metinden her adımda bir madde geri alınarak türetilir (mock). */
export function versionBody(spec: Spec, version: string): string {
  const idx = spec.versions.findIndex((v) => v.version === version)
  if (idx <= 0) return spec.body
  const lines = spec.body.split('\n')
  let drop = idx
  for (let i = lines.length - 1; i >= 0 && drop > 0; i--) {
    if (/^\s*([-*]|\d+[.)])\s/.test(lines[i])) {
      lines.splice(i, 1)
      drop--
    }
  }
  return lines.join('\n')
}

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string }

/** Satır bazlı fark (LCS). */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n')
  const y = b.split('\n')
  const dp: number[][] = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0))
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      out.push({ kind: 'same', text: x[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: 'del', text: x[i++] })
    else out.push({ kind: 'add', text: y[j++] })
  }
  while (i < x.length) out.push({ kind: 'del', text: x[i++] })
  while (j < y.length) out.push({ kind: 'add', text: y[j++] })
  return out
}

/** İmzadan sonra değişen üst düzey blok sıraları. */
export function changedBlocks(snapshot: string | undefined, body: string): Set<number> {
  const out = new Set<number>()
  if (snapshot === undefined) return out
  const a = parseBlocks(snapshot).map((b) => b.raw)
  const b = parseBlocks(body).map((x) => x.raw)
  b.forEach((raw, i) => {
    if (a[i] !== raw) out.add(i)
  })
  return out
}

/* ---------- belge yardımcıları ---------- */

export const DOC_KINDS = ['Analiz', 'Kılavuz', 'Teknik', 'Rehber', 'Not'] as const
export type DocKind = (typeof DOC_KINDS)[number]

const KIND_BY_ID: Record<string, DocKind> = {
  'doc-sr-analiz': 'Analiz',
  'doc-sr-saha': 'Analiz',
  'doc-sr-yedek': 'Kılavuz',
  'doc-ia-sablon': 'Rehber',
  'doc-tt-token': 'Teknik',
  'doc-tt-arch': 'Teknik',
}
export const docKind = (d: Doc): DocKind => KIND_BY_ID[d.id] ?? 'Not'

/** Tüm projelerin belgeleri (müşteri görünümü uygulanır). Kapsam için `useScopedRecords('docs')`. */
export function useVisibleDocs(): Doc[] {
  const all = useStore((s) => s.docs)
  const customerView = useStore((s) => s.customerView)
  return useMemo(() => visibleRecords(all, customerView), [all, customerView])
}

export const DOC_TEMPLATE_BODY = '## Başlık\n\nYazmaya başlayın.'

/** İş durumu etiketleri (İşler modülünün durum kısa adları). */
export const ISSUE_STATUS: Record<string, string> = {
  backlog: 'Backlog',
  blocked: 'Spec/imza bekliyor',
  todo: 'Yapılacak',
  doing: 'Devam ediyor',
  review: 'İncelemede',
  done: 'Tamam',
  canceled: 'İptal',
}

/** Spec'e bağlı işler: spec'in `links.to` listesindeki işler + `refs` ile spec'e bağlanan işler (arşivli olmayan). */
export function linkedIssuesOf(spec: Spec, issues: Issue[]): Issue[] {
  const ids = new Set(spec.links.to)
  return issues.filter((t) => !t.archived && (ids.has(t.id) || t.refs.some((r) => r.kind === 'spec' && r.id === spec.id)))
}
