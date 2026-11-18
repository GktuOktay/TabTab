import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Input, Modal, Select, Textarea, Toggle, Avatar } from '../../ui'
import { pushFlag } from '../../ui/flags'
import { useActions, useIssues } from '../../data'
import type { IssueStatus, Priority } from '@tabtab/domain'
import { PRIORITY_COLOR, PRIORITY_LABEL, personOf, type Ctx } from './model'
import { DateValue, MultiPicker, SinglePicker, cycleOptions, labelOptions, moduleOptions, peopleOptions, priorityOptions, stateOptions } from './pickers'
import { dyn } from '../../ui/dyn'

interface Form {
  projectId: string
  title: string
  description: string
  status: IssueStatus
  priority: Priority
  assignees: string[]
  labelIds: string[]
  startDate: string | null
  dueDate: string | null
  cycleId: string
  moduleIds: string[]
  parentId: string
}

const blank = (projectId: string, status: IssueStatus = 'backlog'): Form => ({ projectId, title: '', description: '', status, priority: 'none', assignees: [], labelIds: [], startDate: null, dueDate: null, cycleId: '', moduleIds: [], parentId: '' })

export interface CreateIssueProps {
  open: boolean
  onClose: () => void
  ctx: Ctx
  /** Önceden doldurulacak alanlar (ör. üst iş, cycle). */
  initial?: Partial<Form>
}

export function CreateIssueModal({ open, onClose, ctx, initial }: CreateIssueProps) {
  const { createIssue: create, setIssueParent: setParent } = useActions()
  const { data: all } = useIssues()
  const nav = useNavigate()
  const defaultProject = initial?.projectId ?? ctx.projects[0]?.id ?? ''
  const [f, setF] = useState<Form>(() => ({ ...blank(defaultProject), ...initial }))
  const [another, setAnother] = useState(false)
  const [err, setErr] = useState('')
  const wrap = useRef<HTMLDivElement>(null)
  const titleEl = () => wrap.current?.querySelector<HTMLInputElement>('input') ?? null

  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setF({ ...blank(defaultProject), ...initial })
      setErr('')
    }
  }

  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }))
  const parents = useMemo(() => all.filter((x) => x.projectId === f.projectId && !x.archived), [all, f.projectId])
  const submit = async () => {
    if (!f.title.trim()) {
      setErr('Başlık gerekli.')
      titleEl()?.focus()
      return
    }
    const r = await create({
      projectId: f.projectId,
      title: f.title,
      description: f.description,
      status: f.status,
      priority: f.priority,
      assignees: f.assignees,
      labelIds: f.labelIds,
      startDate: f.startDate,
      dueDate: f.dueDate,
      cycleId: f.cycleId || null,
      moduleIds: f.moduleIds,
      parentId: null,
    })
    if (!r.ok) return
    const issue = r.data
    if (f.parentId) await setParent(issue.id, f.parentId)
    pushFlag({ channel: 'basari', title: `${issue.key} oluşturuldu`, description: issue.title, actions: [{ label: 'Aç', onClick: () => nav(`/isler/${issue.id}`) }] })
    if (another) {
      set({ title: '', description: '' })
      setErr('')
      setTimeout(() => titleEl()?.focus(), 0)
    } else onClose()
  }
  const proj = ctx.projects.find((p) => p.id === f.projectId)
  const person = f.assignees.map((a) => personOf(ctx, a))
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="İş oluştur"
      size="md"
      initialFocus={titleEl}
      footer={
        <>
          <Toggle label="Bir tane daha oluştur" checked={another} onChange={setAnother} />
          <span className="u-flex-1" />
          <Button onClick={onClose}>İptal</Button>
          <Button variant="primary" onClick={() => void submit()}>İş oluştur</Button>
        </>
      }
    >
      <form className="is-create" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <Select
          label="Proje"
          value={f.projectId}
          onChange={(e) => set({ ...blank(e.target.value, f.status), title: f.title, description: f.description, priority: f.priority, assignees: f.assignees, startDate: f.startDate, dueDate: f.dueDate })}
          options={ctx.projects.map((p) => ({ value: p.id, label: `${p.short} · ${p.title}` }))}
        />
        <div ref={wrap}><Input label="Başlık" required value={f.title} error={err} onChange={(e) => { set({ title: e.target.value }); setErr('') }} placeholder="İşin başlığı" /></div>
        <Textarea label="Açıklama" value={f.description} onChange={(e) => set({ description: e.target.value })} rows={4} placeholder="Ne yapılacak, neden?" />
        <div className="is-create-chips">
          <SinglePicker label="Durum" options={stateOptions(ctx, f.projectId)} value={f.status} onChange={(v) => set({ status: v as IssueStatus })}>
            {ctx.states.find((s) => s.projectId === f.projectId && s.slug === f.status)?.name ?? 'Durum'}
          </SinglePicker>
          <SinglePicker label="Öncelik" options={priorityOptions} value={f.priority} onChange={(v) => set({ priority: v as Priority })}>
            <span className="is-dot dv-bg" ref={dyn({ '--dv-bg': PRIORITY_COLOR[f.priority] })} aria-hidden="true" />
            {f.priority === 'none' ? 'Öncelik' : PRIORITY_LABEL[f.priority]}
          </SinglePicker>
          <SinglePicker label="Atanan" options={[...peopleOptions(ctx), { value: '', label: 'Atamayı kaldır' }]} value={f.assignees[0] ?? ''} onChange={(v) => set({ assignees: v ? [v] : [] })}>
            {person.length ? person.map((p) => <Avatar key={p.id} size="sm" label={p.short} color={p.color} title={p.name} />) : 'Atanan'}
          </SinglePicker>
          <MultiPicker label="Etiket" options={labelOptions(ctx, f.projectId)} value={f.labelIds} onChange={(v) => set({ labelIds: v })}>
            {f.labelIds.length ? `${f.labelIds.length} etiket` : 'Etiket'}
          </MultiPicker>
          <DateValue label="Başlangıç" value={f.startDate} onChange={(v) => set({ startDate: v })} />
          <DateValue label="Bitiş" value={f.dueDate} onChange={(v) => set({ dueDate: v })} />
          <SinglePicker label="Cycle" options={cycleOptions(ctx, f.projectId)} value={f.cycleId} onChange={(v) => set({ cycleId: v })}>
            {ctx.cycles.find((c) => c.id === f.cycleId)?.name ?? 'Cycle'}
          </SinglePicker>
          <MultiPicker label="Modül" options={moduleOptions(ctx, f.projectId)} value={f.moduleIds} onChange={(v) => set({ moduleIds: v })}>
            {f.moduleIds.length ? f.moduleIds.map((id) => ctx.modules.find((m) => m.id === id)?.name ?? id).join(', ') : 'Modül'}
          </MultiPicker>
          <SinglePicker label="Üst iş" options={[{ value: '', label: 'Üst iş yok' }, ...parents.map((p) => ({ value: p.id, label: `${p.key} · ${p.title}` }))]} value={f.parentId} onChange={(v) => set({ parentId: v })}>
            {parents.find((p) => p.id === f.parentId)?.key ?? 'Üst iş'}
          </SinglePicker>
        </div>
        {proj && <p className="subtle is-create-hint">Anahtar {proj.key}-… olarak verilecek.</p>}
      </form>
    </Modal>
  )
}
