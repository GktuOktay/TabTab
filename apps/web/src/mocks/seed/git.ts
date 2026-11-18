/** Git tohumu: ürün deposu (TabTab'ın kendisi) ile yönetilen projelerin depoları ayrı tutulur. */
import type { CiStatus, CommitRef, PullRequestRef, Repository } from '@tabtab/domain'
import { ago } from './util'

/** Mesajdaki `[SRI-42]` biçimli iş anahtarlarını çıkarır (commit mesajı ve PR başlığı için). */
export const issueKeysIn = (text: string): string[] => [...new Set([...text.matchAll(/\[([A-Za-z]{2,}-\d+)\]/g)].map((m) => m[1].toUpperCase()))]

export const PRODUCT_REPO_ID = 'repo-tabtab'

const R = (id: string, projectId: string | null, kind: Repository['kind'], url: string, defaultBranch = 'main'): Repository => ({ id, projectId, kind, url, defaultBranch })

export const repositories: Repository[] = [
  R(PRODUCT_REPO_ID, null, 'product', 'https://git.tabtab.example/tabtab/tabtab'),
  R('repo-sr', 'sr', 'project', 'https://git.sahra.example/sr-ims'),
  R('repo-ia', 'ia', 'project', 'https://git.mavidalga.example/instaanalytic'),
  R('repo-tw', 'tw', 'project', 'https://git.mavidalga.example/twitteranalytic'),
  R('repo-tt', 'tt', 'project', 'https://git.tabtab.example/tabtab/tabtab-prototip', 'master'),
]

const C = (repoId: string, sha: string, message: string, author: string, minutes: number): CommitRef => ({ sha, repoId, message, author, at: ago(minutes), issueKeys: issueKeysIn(message) })

export const commits: CommitRef[] = [
  C('repo-sr', 'a1f3c9e0b7d2', '[SRI-42] Docker socket proxy: izin listesi eklendi', 'react-engineer', 60 * 5),
  C('repo-sr', '7be41d02c9a8', '[SRI-42] Proxy için salt okunur kök dosya sistemi', 'devops-sre', 60 * 4),
  C('repo-sr', '3d90a7716fe5', '[SRI-43] CI: proxy testleri pipeline\'a eklendi', 'devops-sre', 60 * 3),
  C('repo-sr', 'c5e82b4410aa', '[SRI-51] Giriş hata iletisi: odak yönetimi', 'react-engineer', 60 * 2),
  C('repo-sr', '09d6f3e8a1b4', '[SRI-60] Giriş formu doğrulama iletileri', 'react-engineer', 60 * 24 * 2),
  C('repo-ia', '5a7c2e91d0f3', '[IAN-14] Haftalık rapor şablonu', 'react-engineer', 60 * 24 * 2),
  C('repo-ia', 'e4410b9ac7d6', '[IAN-17] Hesap silme: 30 gün bekleme', 'software-architect', 60 * 24 * 9),
  C('repo-tw', '81c0d5a3f9e2', '[TWI-5] Kota sayacı ve otomatik durdurma', 'software-architect', 60 * 24 * 3),
  C('repo-tt', 'f02e6b7d1c85', '[TTB-5] Spec imza akışı (passkey simülasyonu)', 'react-engineer', 60 * 24),
  C(PRODUCT_REPO_ID, '2b8e4f60a9c1', 'Ürün: denetim kaydı ve Principal modeli', 'react-engineer', 60 * 6),
]

const P = (repoId: string, number: number, title: string, state: PullRequestRef['state'], ciStatus: CiStatus, author: string, minutes: number, issueKeys = issueKeysIn(title)): PullRequestRef => ({
  repoId,
  number,
  title,
  state,
  ciStatus,
  issueKeys,
  url: `${repositories.find((r) => r.id === repoId)!.url}/pull/${number}`,
  author,
  updatedAt: ago(minutes),
})

export const pullRequests: PullRequestRef[] = [
  P('repo-sr', 131, '[SRI-42][SRI-43] Docker socket proxy', 'open', 'running', 'devops-sre', 60 * 3),
  P('repo-sr', 128, '[SRI-48] Giriş sınırlaması: artan bekleme süresi', 'merged', 'passed', 'react-engineer', 60 * 24 * 2),
  P('repo-sr', 133, '[SRI-51] Giriş hata durumları', 'open', 'failed', 'react-engineer', 60 * 2),
  P('repo-ia', 77, '[IAN-17] Hesap silme için 30 gün bekleme', 'merged', 'passed', 'software-architect', 60 * 24 * 9),
  P('repo-ia', 79, '[IAN-14] Haftalık rapor üretimi', 'open', 'passed', 'react-engineer', 60 * 24),
  P('repo-tw', 12, '[TWI-5] Kota aşımında otomatik durdurma', 'open', 'none', 'software-architect', 60 * 24 * 2),
  P('repo-tt', 4, '[TTB-5] Spec imza akışı', 'open', 'passed', 'react-engineer', 60 * 24),
  // Ürün deposu: yönetilen projelerin işlerine bağlanmaz.
  P(PRODUCT_REPO_ID, 21, 'Denetim kaydı ve Principal modeli', 'merged', 'passed', 'react-engineer', 60 * 6, []),
  P(PRODUCT_REPO_ID, 22, 'Diyagram ve sohbet verisi ana store\'a taşındı', 'open', 'running', 'react-engineer', 30, []),
]
