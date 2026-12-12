import { ExternalLink } from 'lucide-react'
import { Avatar, Card, Lozenge, ProjectBadge, RelativeTime, formatDay } from '../../ui'
import { isArchivedProject, useAgentList, useGit } from '../../data'
import { t } from './copy'
import { reposOfProject } from '../../mocks/selectors'
import type { Project } from '@tabtab/domain'
import { PROJECT_STATUS, PROJECT_TONE, type ProjectStats } from './mocks'
import { ProgressRing } from '../../ui/charts'

const fmtDate = (d: string) => (d ? formatDay(d) : '-')
const isHttp = (u: string) => /^https?:\/\//i.test(u)
/** Durum rozeti: arşivli projede yalnız `archive.badge` (ikinci "Arşiv" rozeti çizilmez). */
function StatusBadges({ p }: { p: Project }) {
  return isArchivedProject(p) ? <Lozenge tone="def">{t('archive.badge')}</Lozenge> : <Lozenge tone={PROJECT_TONE[p.status]}>{PROJECT_STATUS[p.status]}</Lozenge>
}
/** Arşivli projenin sunucu özeti yoksa sayılar bilinmiyor: 0 diye çizilmez. */
const noSummary = (p: Project, stats: ProjectStats) => !!stats.missing && isArchivedProject(p)

function useAgentsOf(p: Project) {
  const agents = useAgentList()
  return p.agents.map((id) => agents.find((a) => a.id === id)).filter((a) => !!a)
}

/** Liste sayfasındaki zengin proje bilgi kartı (bağlantı olarak kartın tamamı tıklanır). */
export function ProjectCard({ p, stats, href }: { p: Project; stats: ProjectStats; href: React.ReactNode }) {
  const team = useAgentsOf(p)
  const unknown = noSummary(p, stats)
  return (
    <Card className="pcard">
      <div className="pcard-h">
        <ProjectBadge short={p.short} color={p.color} logo={p.logo} />
        <div className="grow">
          <h3>{href}</h3>
          <div className="pcard-code">{p.short} · {p.key}{p.client ? ` · ${p.client}` : ''}</div>
        </div>
        <StatusBadges p={p} />
      </div>
      <p className="pcard-desc">{p.description || 'Açıklama eklenmemiş.'}</p>
      {!unknown && (
        <>
          <div className="pcard-prog">
            <ProgressRing value={stats.progress} size={44} stroke={5} label={`${p.title} faz ilerleme`} />
            <div className="pt">
              <b>{stats.phase ? stats.phase.title : 'Aktif faz yok'}</b>
              <span className="small subtle">{stats.openIssues} açık iş</span>
            </div>
          </div>
          <div className="pcard-cnt" role="group" aria-label="Sayaçlar">
            <div><b>{stats.openIssues}</b><span>Açık iş</span></div>
            <div><b>{stats.questions}</b><span>Açık soru</span></div>
            <div title="İmza bekleyen spec"><b>{stats.signatures}</b><span>İmza</span></div>
            <div><b>{stats.riskCount}</b><span>Risk</span></div>
          </div>
        </>
      )}
      <div className="pcard-f">
        <span className="small subtlest">Güncellendi <RelativeTime value={p.updatedAt} /></span>
        <span className="pcard-av" role="group" aria-label="Sorumlu ajanlar">
          {team.slice(0, 4).map((a) => <Avatar key={a.id} label={a.short} color={a.color} size="sm" title={a.role} />)}
          {team.length > 4 && <Avatar label={`+${team.length - 4}`} color="var(--text-subtlest)" size="sm" title={`${team.length - 4} ajan daha`} />}
        </span>
      </div>
    </Card>
  )
}

/** Proje sayfası Özet sekmesinin başındaki "Proje bilgileri" kartı. */
/** Projenin depoları (yönetilen proje deposu; ürünün kendi deposu Ayarlar > Genel'de ayrıdır). */
function RepoList({ p }: { p: Project }) {
  const { repositories: repos, pullRequests: prs } = useGit()
  const mine = reposOfProject(repos, p.id)
  if (mine.length === 0) return <>{p.repo ? (isHttp(p.repo) ? <a href={p.repo} target="_blank" rel="noreferrer noopener">{p.repo}</a> : <code>{p.repo}</code>) : '-'}</>
  return (
    <ul className="pinfo-repos" aria-label="Depolar">
      {mine.map((r) => {
        const open = prs.filter((x) => x.repoId === r.id && x.state === 'open').length
        return (
          <li key={r.id}>
            {isHttp(r.url) ? <a href={r.url} target="_blank" rel="noreferrer noopener">{r.url}</a> : <code>{r.url}</code>} <span className="subtle">· {r.defaultBranch} · {open} açık PR</span>
          </li>
        )
      })}
    </ul>
  )
}

export function ProjectInfoCard({ p, stats }: { p: Project; stats: ProjectStats }) {
  const team = useAgentsOf(p)
  const unknown = noSummary(p, stats)
  return (
    <Card className="pinfo" aria-label="Proje bilgileri">
      <div className="pinfo-head">
        <ProjectBadge short={p.short} color={p.color} logo={p.logo} />
        <div className="grow">
          <h2>Proje bilgileri</h2>
          <p className="subtle">{p.description || 'Açıklama eklenmemiş.'}</p>
        </div>
        <StatusBadges p={p} />
      </div>
      <dl className="pinfo-dl">
        <div><dt>Ad · kod</dt><dd>{p.title} · {p.short} · {p.key}</dd></div>
        <div><dt>Müşteri</dt><dd>{p.client || '-'}</dd></div>
        <div><dt>Başlangıç</dt><dd>{fmtDate(p.startDate)}</dd></div>
        <div><dt>Hedef bitiş</dt><dd>{fmtDate(p.targetDate)}</dd></div>
        <div><dt>Aktif faz</dt><dd>{unknown || !stats.phase ? '-' : `${stats.phase.title} · %${stats.progress}`}</dd></div>
        <div><dt>Depolar</dt><dd><RepoList p={p} /></dd></div>
        <div><dt>Sayaçlar</dt><dd>{unknown ? '-' : `${stats.openIssues} açık iş · ${stats.questions} açık soru · ${stats.signatures} imza bekleyen · ${stats.riskCount} risk`}</dd></div>
        <div><dt>Son güncelleme</dt><dd><RelativeTime value={p.updatedAt} /></dd></div>
        <div><dt>Sorumlu ajanlar</dt><dd>{team.length ? <span className="pinfo-chips">{team.map((a) => <span key={a.id} className="u-display-inline-flex_gap-6_align-items-center"><Avatar label={a.short} color={a.color} size="sm" />{a.role}</span>)}</span> : '-'}</dd></div>
        <div><dt>Etiketler</dt><dd>{p.tags.length ? <span className="pinfo-chips">{p.tags.map((t) => <span key={t} className="tag">{t}</span>)}</span> : '-'}</dd></div>
        <div><dt>Bağlantılar</dt><dd>{p.externalLinks.length ? <span className="pinfo-chips">{p.externalLinks.filter((l) => isHttp(l.url)).map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer noopener" className="u-display-inline-flex_gap-4_align-items-center">{l.label}<ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" /></a>)}</span> : '-'}</dd></div>
      </dl>
    </Card>
  )
}
