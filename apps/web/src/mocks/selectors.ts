import { useMemo } from 'react'
import { useStore, type MockStore } from './store'
import type { ChatChannel, ChatMessage, CommitRef, Counts, PullRequestRef, Repository, Visibility } from '@tabtab/domain'

export interface VisibilityOpts {
  /** Müşteri görünümü açık mı. */
  customerView: boolean
  /** Seçili proje id'leri; boş ya da verilmemiş = tüm projeler. */
  scope?: string[]
}

/**
 * Tek görünürlük seçicisi (sayaçlar, listeler, detay sayfaları aynısını kullanır).
 * - Kapsam: `scope` doluysa kaydın `projectId`'si içinde olmalı (projectId'si olmayan kayıt kapsamdan etkilenmez).
 * - Müşteri görünümü: yalnız `visibility === 'customer'`. `visibility` alanı olmayan kayıt VARSAYILAN GİZLİDİR.
 */
export function isVisible(record: { projectId?: string; visibility?: Visibility }, opts: VisibilityOpts): boolean {
  const scope = opts.scope ?? []
  if (scope.length && record.projectId !== undefined && !scope.includes(record.projectId)) return false
  return opts.customerView ? record.visibility === 'customer' : true
}

/** Müşteri görünümü açıkken yalnız müşteriye açık kayıtları bırakır (`isVisible`). */
export function visibleRecords<T extends { visibility?: Visibility }>(records: T[], customerView: boolean): T[] {
  return records.filter((r) => isVisible(r, { customerView }))
}

type CountState = Pick<MockStore, 'questions' | 'approvals' | 'expectations' | 'notifications'>

/** Sayaçlar: açık sorular, bekleyen onaylar, açık Beklenenler, okunmamış bildirimler. Hepsi `isVisible` ile süzülür. */
export function computeCounts(s: CountState, opts: VisibilityOpts): Counts {
  const vis = (r: { projectId?: string; visibility?: Visibility }) => isVisible(r, opts)
  return {
    questions: s.questions.filter((q) => q.status === 'open' && vis(q)).length,
    approvals: s.approvals.filter((a) => a.status === 'pending' && vis(a)).length,
    expectations: s.expectations.filter((e) => e.status === 'open' && vis(e)).length,
    notifications: s.notifications.filter((n) => n.kind === 'bildirim' && !n.read && vis(n)).length,
  }
}

/** Üst çubuk ve sol menü sayaçları; kapsam ve müşteri görünümüne uyar. */
export function useCounts(): Counts {
  const questions = useStore((s) => s.questions)
  const approvals = useStore((s) => s.approvals)
  const expectations = useStore((s) => s.expectations)
  const notifications = useStore((s) => s.notifications)
  const customerView = useStore((s) => s.customerView)
  const scope = useStore((s) => s.scope)
  return useMemo(() => computeCounts({ questions, approvals, expectations, notifications }, { customerView, scope }), [questions, approvals, expectations, notifications, customerView, scope])
}

export function useProject(id: string | undefined) {
  return useStore((s) => s.projects.find((p) => p.id === id))
}

/** Bir projeye ait kayıtlar (örn. `useProjectRecords('questions', 'sr')`). Müşteri görünümü uygulanır. */
export function useProjectRecords<K extends 'issues' | 'questions' | 'decisions' | 'specs' | 'approvals' | 'requirements' | 'risks' | 'deliveries' | 'reports' | 'docs' | 'phases' | 'workPackages'>(
  key: K,
  projectId: string,
) {
  const all = useStore((s) => s[key])
  const customerView = useStore((s) => s.customerView)
  return useMemo(() => visibleRecords(all.filter((r) => r.projectId === projectId) as Array<(typeof all)[number]>, customerView), [all, projectId, customerView])
}

/* ---------- sohbet ---------- */

/** Okunmamış: son okuma ile CEO'nun son mesajından sonra gelen, CEO dışı kişilerin mesajları. */
export function unreadCount(chat: ChatMessage[], channel: ChatChannel | undefined, channelId = channel?.id): number {
  const inChannel = chat.filter((m) => m.projectId === channelId)
  const lastCeo = [...inChannel].reverse().find((m) => m.author === 'ceo')?.createdAt ?? ''
  const since = [channel?.lastReadAt ?? '', lastCeo].sort().at(-1) ?? ''
  return inChannel.filter((m) => m.author !== 'ceo' && m.createdAt > since).length
}

/** Kanal id'si -> okunmamış sayısı (store'dan). */
export function useUnread(channelIds: string[]): Record<string, number> {
  const chat = useStore((s) => s.chat)
  const channels = useStore((s) => s.channels)
  return useMemo(() => Object.fromEntries(channelIds.map((id) => [id, unreadCount(chat, channels.find((c) => c.id === id), id)])), [channelIds, chat, channels])
}

/* ---------- git ---------- */

/** İşe bağlı PR'lar (PR başlığındaki `[SRI-42]` anahtarlarıyla). */
export const pullRequestsOfIssue = (prs: PullRequestRef[], issueKey: string): PullRequestRef[] => prs.filter((p) => p.issueKeys.includes(issueKey))
export const commitsOfIssue = (commits: CommitRef[], issueKey: string): CommitRef[] => commits.filter((c) => c.issueKeys.includes(issueKey))
/** Projenin depoları (yalnız `kind:'project'`). Ürün deposu karışmaz: `productRepos`. */
export const reposOfProject = (repos: Repository[], projectId: string): Repository[] => repos.filter((r) => r.kind === 'project' && r.projectId === projectId)
export const productRepos = (repos: Repository[]): Repository[] => repos.filter((r) => r.kind === 'product')
/** Teslimdeki `#131` PR numarasını o projenin depolarındaki PR kaydıyla eşler. */
export function pullRequestOfDelivery(prs: PullRequestRef[], repos: Repository[], d: { projectId: string; pr: string | null }): PullRequestRef | undefined {
  const num = Number(d.pr?.replace('#', ''))
  if (!Number.isFinite(num)) return undefined
  const ids = reposOfProject(repos, d.projectId).map((r) => r.id)
  return prs.find((p) => p.number === num && ids.includes(p.repoId))
}
