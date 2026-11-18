import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Avatar, Button, DatePicker, Input, LogoUpload, Modal, Select, TagInput, Textarea, cx } from '../../ui'
import type { ProjectInput } from '../../mocks/store'
import { useActions, useAgentList, useProject } from '../../data'
import { PROJECT_COLORS, PROJECT_STATUS, shortOf } from '../../mocks/projects'
import type { Project, ProjectLink } from '@tabtab/domain'
import { dyn } from '../../ui/dyn'

const isHttp = (u: string) => /^https?:\/\/\S+$/i.test(u.trim())

interface Draft {
  title: string
  short: string
  color: string
  logo: string | null
  client: string
  description: string
  status: Project['status']
  startDate: string
  targetDate: string
  repo: string
  agents: string[]
  tags: string[]
  externalLinks: ProjectLink[]
}

const today = () => new Date().toISOString().slice(0, 10)

function toDraft(p: Project | undefined): Draft {
  if (!p) return { title: '', short: '', color: PROJECT_COLORS[0], logo: null, client: '', description: '', status: 'active', startDate: today(), targetDate: '', repo: '', agents: [], tags: [], externalLinks: [] }
  return { title: p.title, short: p.short, color: p.color, logo: p.logo, client: p.client, description: p.description, status: p.status, startDate: p.startDate, targetDate: p.targetDate, repo: p.repo, agents: p.agents, tags: p.tags, externalLinks: p.externalLinks }
}

export interface ProjectFormModalProps {
  open: boolean
  onClose: () => void
  /** Düzenlenecek proje; yoksa yeni proje oluşturulur. */
  projectId?: string | null
  onCreated?: (p: Project) => void
}

/** Proje bilgileri formu: "Yeni proje" ve "Düzenle" aynı alanlarla çalışır. */
export function ProjectFormModal({ open, onClose, projectId, onCreated }: ProjectFormModalProps) {
  const project = useProject(projectId ?? undefined)
  if (!open) return null
  return <ProjectForm key={projectId ?? 'new'} project={project} onClose={onClose} onCreated={onCreated} />
}

function ProjectForm({ project, onClose, onCreated }: { project?: Project; onClose: () => void; onCreated?: (p: Project) => void }) {
  const agents = useAgentList()
  const { createProject, updateProject } = useActions()
  const [d, setD] = useState<Draft>(() => toDraft(project))
  const [tried, setTried] = useState(false)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }))

  const errors = {
    title: d.title.trim() ? '' : 'Proje adı gerekli.',
    dates: d.targetDate && d.startDate && d.targetDate < d.startDate ? 'Hedef bitiş, başlangıçtan önce olamaz.' : '',
    links: d.externalLinks.some((l) => (l.label.trim() || l.url.trim()) && !isHttp(l.url)) ? 'Bağlantılar http:// ya da https:// ile başlamalı.' : '',
  }
  const invalid = Boolean(errors.title || errors.dates || errors.links)

  const save = () => {
    setTried(true)
    if (invalid) return
    const input: ProjectInput = {
      title: d.title,
      short: d.short || shortOf(d.title),
      color: d.color,
      logo: d.logo,
      client: d.client,
      description: d.description,
      status: d.status,
      startDate: d.startDate,
      targetDate: d.targetDate,
      repo: d.repo,
      agents: d.agents,
      tags: d.tags,
      externalLinks: d.externalLinks.filter((l) => l.url.trim()).map((l) => ({ label: l.label.trim() || l.url.trim(), url: l.url.trim() })),
    }
    if (project) {
      void updateProject(project.id, { ...input, short: input.short?.trim().toLocaleUpperCase('tr-TR').slice(0, 3) }).then((r) => r.ok && onClose())
    } else {
      void createProject(input).then((r) => {
        if (!r.ok) return
        onClose()
        onCreated?.(r.data)
      })
    }
  }

  const setLink = (i: number, patch: Partial<ProjectLink>) => set('externalLinks', d.externalLinks.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const toggleAgent = (id: string) => set('agents', d.agents.includes(id) ? d.agents.filter((a) => a !== id) : [...d.agents, id])

  return (
    <Modal
      open
      onClose={onClose}
      title={project ? 'Proje bilgilerini düzenle' : 'Yeni proje'}
      size="md"
      closeButton
      footer={
        <>
          <Button variant="subtle" onClick={onClose}>Vazgeç</Button>
          <Button variant="primary" onClick={save}>{project ? 'Kaydet' : 'Projeyi oluştur'}</Button>
        </>
      }
    >
      <form className="pform" onSubmit={(e) => { e.preventDefault(); save() }} noValidate>
        <LogoUpload value={d.logo} onChange={(v) => set('logo', v)} short={d.short || shortOf(d.title || 'P')} color={d.color} />
        <Input label="Proje adı" required value={d.title} onChange={(e) => set('title', e.target.value)} error={tried ? errors.title : ''} autoComplete="off" />
        <div className="pform-row">
          <Input label="Kısa kod" help="2-3 harf; rozet ve listelerde görünür." value={d.short} maxLength={3} placeholder={shortOf(d.title || 'Proje')} onChange={(e) => set('short', e.target.value.toLocaleUpperCase('tr-TR'))} />
          <div className="field">
            <span className="pform-l" id="pf-color">Renk</span>
            <div className="pform-sw" role="radiogroup" aria-labelledby="pf-color">
              {PROJECT_COLORS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={d.color === c} aria-label={c} className={cx('sw dv-bg', d.color === c && 'on')} ref={dyn({ '--dv-bg': c })} onClick={() => set('color', c)} />
              ))}
            </div>
          </div>
        </div>
        <Input label="Müşteri" value={d.client} onChange={(e) => set('client', e.target.value)} autoComplete="off" />
        <Textarea label="Kısa açıklama" rows={3} maxLength={240} counter value={d.description} onChange={(e) => set('description', e.target.value)} />
        <div className="pform-row">
          <Select label="Durum" value={d.status} onChange={(e) => set('status', e.target.value as Project['status'])} options={(Object.entries(PROJECT_STATUS) as Array<[Project['status'], string]>).map(([value, label]) => ({ value, label }))} />
          <DatePicker label="Başlangıç" value={d.startDate} onChange={(e) => set('startDate', e.target.value)} />
          <DatePicker label="Hedef bitiş" value={d.targetDate} onChange={(e) => set('targetDate', e.target.value)} error={tried ? errors.dates : ''} />
        </div>
        <Input label="Depo (yol ya da URL)" value={d.repo} onChange={(e) => set('repo', e.target.value)} autoComplete="off" />
        <fieldset className="pform-fs">
          <legend>Sorumlu ajanlar</legend>
          <div className="pform-ag">
            {agents.map((a) => (
              <label key={a.id} className={cx('chip-check', d.agents.includes(a.id) && 'on')}>
                <input type="checkbox" checked={d.agents.includes(a.id)} onChange={() => toggleAgent(a.id)} />
                <Avatar label={a.short} color={a.color} size="sm" />
                {a.role}
              </label>
            ))}
          </div>
        </fieldset>
        <TagInput label="Etiketler" value={d.tags} onChange={(v) => set('tags', v)} />
        <fieldset className="pform-fs">
          <legend>Bağlantılar</legend>
          {d.externalLinks.map((l, i) => (
            <div className="pform-link" key={i}>
              <Input aria-label={`Bağlantı ${i + 1} adı`} placeholder="Ad (ör. Canlı site)" value={l.label} onChange={(e) => setLink(i, { label: e.target.value })} />
              <Input aria-label={`Bağlantı ${i + 1} adresi`} placeholder="https://" value={l.url} onChange={(e) => setLink(i, { url: e.target.value })} />
              <Button variant="subtle" icon aria-label={`Bağlantı ${i + 1} sil`} onClick={() => set('externalLinks', d.externalLinks.filter((_, j) => j !== i))}><X size={16} strokeWidth={1.75} aria-hidden="true" /></Button>
            </div>
          ))}
          {tried && errors.links && <span className="err-msg" role="alert">{errors.links}</span>}
          <Button size="sm" onClick={() => set('externalLinks', [...d.externalLinks, { label: '', url: '' }])}><Plus size={14} strokeWidth={1.75} aria-hidden="true" /> Bağlantı ekle</Button>
        </fieldset>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
