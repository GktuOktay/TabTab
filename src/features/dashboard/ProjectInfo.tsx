import { ExternalLink, Pencil } from 'lucide-react'
import { Avatar, Button, Card, Lozenge, ProjectBadge, RelativeTime } from '../../ui'
import { useStore } from '../../mocks/store'
import { reposOfProject } from '../../mocks/selectors'
import type { Project } from '../../mocks/types'
import { PROJECT_STATUS, PROJECT_TONE, type ProjectStats } from './mocks'
import { Bar } from './parts'

const fmtDate = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' }) : '-')
const isHttp = (u: string) => /^https?:\/\//i.test(u)

function useAgentsOf(p: Project) {
  const agents = useStore((s) => s.agents)
  return p.agents.map((id) => agents.find((a) => a.id === id)).filter((a) => !!a)
}

/** Liste sayfasındaki zengin proje bilgi kartı (bağlantı olarak kartın tamamı tıklanır). */
export function ProjectCard({ p, stats, href }: { p: Project; stats: ProjectStats; href: React.ReactNode }) {
  const team = useAgentsOf(p)
  return (
    <Card className="pcard">
      <div className="pcard-h">
        <ProjectBadge short={p.short} color={p.color} logo={p.logo} />
        <div className="grow">
          <h3>{href}</h3>
          <div className="pcard-code">{p.short} · {p.key}{p.client ? ` · ${p.client}` : ''}</div>
        </div>
        <Lozenge tone={PROJECT_TONE[p.status]}>{PROJECT_STATUS[p.status]}</Lozenge>
      </div>
      <p className="pcard-desc">{p.description || 'Açıklama eklenmemiş.'}</p>
      <div>
        <div className="small subtle" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
          <span>{stats.phase ? `${stats.phase.title}` : 'Aktif faz yok'}</span>
          <span>%{stats.progress}</span>
        </div>
        <Bar value={stats.progress} label={`${p.title} ilerleme`} />
      </div>
      <div className="pcard-cnt" role="group" aria-label="Sayaçlar">
        <div><b>{stats.openIssues}</b><span>Açık iş</span></div>
        <div><b>{stats.questions}</b><span>Açık soru</span></div>
        <div title="İmza bekleyen spec"><b>{stats.signatures}</b><span>İmza</span></div>
        <div><b>{stats.riskCount}</b><span>Risk</span></div>
      </div>
      <div className="pcard-f">
        <span className="small subtlest">Güncellendi <RelativeTime value={p.updatedAt} /></span>
        <span className="pcard-av" role="group" aria-label="Sorumlu ajanlar">
          {team.slice(0, 4).map((a) => <Avatar key={a.id} label={a.short} color={a.color} size="sm" title={a.role} />)}
          {team.length > 4 && <Avatar label={`+${team.length - 4}`} color="var(--bg-neutral-bold, #626F86)" size="sm" title={`${team.length - 4} ajan daha`} />}
        </span>
      </div>
    </Card>
  )
}

/** Proje sayfası Özet sekmesinin başındaki "Proje bilgileri" kartı. */
/** Projenin depoları (yönetilen proje deposu; ürünün kendi deposu Ayarlar > Genel'de ayrıdır). */
function RepoList({ p }: { p: Project }) {
  const repos = useStore((s) => s.repositories)
  const prs = useStore((s) => s.pullRequests)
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

export function ProjectInfoCard({ p, stats, onEdit }: { p: Project; stats: ProjectStats; onEdit: () => void }) {
  const team = useAgentsOf(p)
  return (
    <Card className="pinfo" aria-label="Proje bilgileri">
      <div className="pinfo-head">
        <ProjectBadge short={p.short} color={p.color} logo={p.logo} />
        <div className="grow">
          <h2>Proje bilgileri</h2>
          <p className="subtle">{p.description || 'Açıklama eklenmemiş.'}</p>
        </div>
        <Lozenge tone={PROJECT_TONE[p.status]}>{PROJECT_STATUS[p.status]}</Lozenge>
        <Button size="sm" onClick={onEdit}><Pencil size={14} strokeWidth={1.75} aria-hidden="true" /> Düzenle</Button>
      </div>
      <dl className="pinfo-dl">
        <div><dt>Ad · kod</dt><dd>{p.title} · {p.short} · {p.key}</dd></div>
        <div><dt>Müşteri</dt><dd>{p.client || '-'}</dd></div>
        <div><dt>Başlangıç</dt><dd>{fmtDate(p.startDate)}</dd></div>
        <div><dt>Hedef bitiş</dt><dd>{fmtDate(p.targetDate)}</dd></div>
        <div><dt>Aktif faz</dt><dd>{stats.phase ? `${stats.phase.title} · %${stats.progress}` : '-'}</dd></div>
        <div><dt>Depolar</dt><dd><RepoList p={p} /></dd></div>
        <div><dt>Sayaçlar</dt><dd>{stats.openIssues} açık iş · {stats.questions} açık soru · {stats.signatures} imza bekleyen · {stats.riskCount} risk</dd></div>
        <div><dt>Son güncelleme</dt><dd><RelativeTime value={p.updatedAt} /></dd></div>
        <div><dt>Sorumlu ajanlar</dt><dd>{team.length ? <span className="pinfo-chips">{team.map((a) => <span key={a.id} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><Avatar label={a.short} color={a.color} size="sm" />{a.role}</span>)}</span> : '-'}</dd></div>
        <div><dt>Etiketler</dt><dd>{p.tags.length ? <span className="pinfo-chips">{p.tags.map((t) => <span key={t} className="tag">{t}</span>)}</span> : '-'}</dd></div>
        <div><dt>Bağlantılar</dt><dd>{p.externalLinks.length ? <span className="pinfo-chips">{p.externalLinks.filter((l) => isHttp(l.url)).map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer noopener" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>{l.label}<ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" /></a>)}</span> : '-'}</dd></div>
      </dl>
    </Card>
  )
}
