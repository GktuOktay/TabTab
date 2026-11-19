import { PenpotMessageCards } from '../penpot/PenpotLinks'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, HelpCircle, ListChecks, Paperclip, Scale, ShieldCheck, ClipboardList, FileSignature } from 'lucide-react'
import type { ReactNode } from 'react'
import { useActions, useApprovals, useProjects, useQuestions } from '../../data'
import { useConvertChatMessage } from '../../data/chat'
import { Button, ConfirmDialog, Input, Lozenge, Modal, Select, Textarea, pushFlag, type LozengeTone } from '../../ui'
import type { ChatAttachmentInfo, ChatChannelInfo, ChatConvertInput, ChatMessageInfo, ChatRefInfo } from '../../repo'
import { ReasonModal } from '../specs/parts'
import { QuestionForm } from './QuestionForm'

// WP-7: mesajın altındaki iç bağlantı önizlemeleri, üretilmiş kayıt kartları (soru/onay satır içi), ekler ve "mesajdan kayıt" penceresi.
// Önizleme verisi sunucudan gelir (dış adres çekilmez). Başlıklar ajan yazımı olabilir: yalnız düz metin olarak gösterilir.

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

export const REF_PATH: Record<ChatRefInfo['type'], (id: string) => string> = {
  issue: (id) => `/isler/${id}`,
  question: (id) => `/sorular/${id}`,
  decision: (id) => `/kararlar/${id}`,
  spec: (id) => `/specler/${id}`,
  expectation: () => '/?k=beklenen',
  approval: () => '/onaylar',
  document: (id) => `/belgeler/${id}`,
}

const REF_ICON: Record<ChatRefInfo['type'], ReactNode> = {
  issue: <ListChecks {...ICON} />,
  question: <HelpCircle {...ICON} />,
  decision: <Scale {...ICON} />,
  spec: <FileSignature {...ICON} />,
  expectation: <ClipboardList {...ICON} />,
  approval: <ShieldCheck {...ICON} />,
  document: <FileText {...ICON} />,
}

const STATUS_TONE: Record<string, LozengeTone> = { open: 'q', pending: 'warn', answered: 'done', approved: 'done', done: 'done', rejected: 'err', withdrawn: 'def', draft: 'def', published: 'done' }

export function RefPreview({ r }: { r: ChatRefInfo }) {
  return (
    <Link to={REF_PATH[r.type](r.id)} className="cc-link" aria-label={`${r.key}: ${r.title}`}>
      {REF_ICON[r.type]}
      <span className="cc-key">{r.key}</span>
      <span className="cc-title">{r.title}</span>
      <Lozenge tone={STATUS_TONE[r.status] ?? 'def'}>{r.status}</Lozenge>
    </Link>
  )
}

/** Satır içi soru kartı: şıklar kartta, CEO yerinde cevaplar (kayıt sunucuda, soru ekranıyla aynı eylem). */
function QuestionRefCard({ r }: { r: ChatRefInfo }) {
  const questions = useQuestions()
  const { answerQuestion } = useActions()
  const q = questions.data.find((x) => x.id === r.id)
  if (!q) return <RefPreview r={r} />
  return (
    <section className="cc cc-q" aria-label={`Soru ${r.key}`}>
      <header className="cc-h">
        <HelpCircle {...ICON} />
        <Link to={REF_PATH.question(r.id)} className="cc-key">
          {r.key}
        </Link>
        <span className="cc-title">{q.title}</span>
      </header>
      <QuestionForm question={q} answerFn={(id, input) => answerQuestion(id, input)} />
    </section>
  )
}

/** Satır içi onay kartı: asla otomatik onaylanmaz; "Onayla" passkey penceresini açar, karar sunucuda imzayla doğrulanır. */
function ApprovalRefCard({ r }: { r: ChatRefInfo }) {
  const approvals = useApprovals()
  const { decideApproval } = useActions()
  const a = approvals.data.find((x) => x.id === r.id)
  const [confirm, setConfirm] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!a) return <RefPreview r={r} />
  const decide = async (d: 'approved' | 'rejected', note?: string) => {
    setBusy(true)
    setErr('')
    const res = await decideApproval(a.id, d, note)
    setBusy(false)
    if (!res.ok) setErr(res.reason)
  }
  return (
    <section className="cc cc-w" aria-label={`Onay ${a.key}`}>
      <header className="cc-h">
        <ShieldCheck {...ICON} />
        <Link to={REF_PATH.approval(a.id)} className="cc-key">
          {a.key}
        </Link>
        <span className="cc-title">{a.title}</span>
      </header>
      <p className="cc-p">{a.action}</p>
      <p className="cc-p subtle">
        Etki: {a.impact} · {a.reversible ? 'Geri alınabilir' : 'Geri alınamaz'}
      </p>
      {err && (
        <p className="cc-p" role="alert">
          {err}
        </p>
      )}
      {busy && (
        <p className="cc-p subtle" role="status">
          Karar kaydediliyor…
        </p>
      )}
      {a.status === 'pending' ? (
        <div className="qf-actions">
          <Button size="sm" variant="subtle" disabled={busy} onClick={() => setRejecting(true)} aria-label={`Reddet: ${a.title}`}>
            Reddet
          </Button>
          {a.type === 'imza' && a.specId ? (
            <Link className="btn sm warn" to={`/specler/${a.specId}`}>
              Spec'te imzala
            </Link>
          ) : (
            <Button size="sm" variant="primary" disabled={busy} onClick={() => setConfirm(true)} aria-label={`Onayla: ${a.title}`}>
              Onayla
            </Button>
          )}
        </div>
      ) : (
        <Lozenge tone={a.status === 'approved' ? 'done' : 'err'}>{a.status === 'approved' ? 'Onaylandı' : 'Reddedildi'}</Lozenge>
      )}
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Onayla"
        description={`${a.action} — ${a.impact}. ${a.reversible ? '' : 'Bu işlem geri alınamaz. '}Onayla'ya bastığınızda oturumunuzla karar verilir (politika passkey isterse tarayıcı passkey doğrulaması da ister).`}
        confirmLabel="Onayla"
        tone={a.type === 'silme' ? 'danger' : 'primary'}
        {...(a.type === 'silme' ? { typeToConfirm: 'SİL' } : {})}
        onConfirm={() => {
          setConfirm(false)
          void decide('approved')
        }}
      />
      <ReasonModal open={rejecting} onClose={() => setRejecting(false)} title={`Reddet: ${a.title}`} label="Not (gerekçe)" help="Ajan bu notu görür." confirmLabel="Reddet" tone="danger" onSubmit={(note) => void decide('rejected', note)} />
    </section>
  )
}

export function MessageAttachments({ items }: { items: ChatAttachmentInfo[] }) {
  if (!items.length) return null
  return (
    <ul className="cmp-files" aria-label="Ekler">
      {items.map((a) => (
        <li key={a.id}>
          {a.mime.startsWith('image/') ? (
            <a href={a.url} target="_blank" rel="noopener noreferrer" aria-label={`Görseli aç: ${a.name}`}>
              <img className="msg-img" src={a.url} alt={a.name} loading="lazy" />
            </a>
          ) : (
            <a className="chip msg-file" href={a.url} target="_blank" rel="noopener noreferrer">
              <Paperclip size={14} strokeWidth={1.75} aria-hidden="true" />
              {a.name}
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Mesajın altı: ekler, bağlantı önizlemeleri, üretilmiş kayıtlar (soru/onay kart, diğerleri önizleme). */
export function MessageExtras({ m }: { m: ChatMessageInfo }) {
  const derivedIds = new Set(m.derived.map((d) => d.id))
  const previews = m.previews.filter((p) => !derivedIds.has(p.id))
  return (
    <>
      <MessageAttachments items={m.attachments} />
      <PenpotMessageCards messageId={m.id} text={m.text} />
      {m.derived.map((d) => (d.type === 'question' ? <QuestionRefCard key={d.id} r={d} /> : d.type === 'approval' ? <ApprovalRefCard key={d.id} r={d} /> : <RefPreview key={d.id} r={d} />))}
      {previews.map((p) => (
        <RefPreview key={p.id} r={p} />
      ))}
    </>
  )
}

export type ConvertTo = ChatConvertInput['to']
export const CONVERT_LABEL: Record<ConvertTo, string> = { question: 'Soru aç', expectation: 'Beklenen ekle', approval: 'Onay iste', issue: 'İş aç', document: 'Belge oluştur' }

const firstLine = (t: string): string => (t.split('\n').find((l) => l.trim()) ?? '').replace(/&lt;/g, '<').trim().slice(0, 120)

/** Mesajdan kayıt: başlık (ön dolu), gerekirse proje (DM/genel kanal) ve türe özel alanlar. Kayıt sunucuda, denetimle açılır. */
export function ConvertDialog({ message, to, channel, onClose }: { message: ChatMessageInfo; to: ConvertTo; channel: ChatChannelInfo; onClose: () => void }) {
  const projects = useProjects().data
  const convert = useConvertChatMessage()
  const [title, setTitle] = useState(firstLine(message.text))
  const [projectId, setProjectId] = useState(channel.projectId ?? '')
  const [options, setOptions] = useState('')
  const [apType, setApType] = useState<'push' | 'deploy' | 'silme'>('deploy')
  const [impact, setImpact] = useState('')
  const [reversible, setReversible] = useState('yes')
  const [error, setError] = useState('')
  const needsProject = channel.kind !== 'project'

  const submit = () => {
    setError('')
    if (needsProject && !projectId) return setError('Proje seçin.')
    if (to === 'approval' && !impact.trim()) return setError('Etkiyi yazın.')
    const base = { ...(needsProject ? { projectId } : {}) }
    const t = title.trim() ? { title: title.trim() } : {}
    let input: ChatConvertInput
    if (to === 'question') {
      const opts = options.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 6).map((label) => ({ label }))
      input = { to, ...base, ...t, ...(opts.length ? { options: opts } : {}) }
    } else if (to === 'approval') input = { to, ...base, type: apType, ...(title.trim() ? { action: title.trim() } : {}), impact: impact.trim(), reversible: reversible === 'yes' }
    else input = { to, ...base, ...t }
    convert.mutate(
      { messageId: message.id, input },
      {
        onSuccess: (r) => {
          pushFlag({ channel: 'basari', title: `${r.record.key} açıldı`, description: r.record.title })
          onClose()
        },
        onError: (e) => setError(e.message),
      },
    )
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={CONVERT_LABEL[to]}
      footer={
        <>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button variant="primary" onClick={submit} disabled={convert.isPending}>
            {CONVERT_LABEL[to]}
          </Button>
        </>
      }
    >
      <div className="u-display-flex_gap-12_flex-wrap-wrap_align-items-center">
        <p className="subtle">Mesaj metni kaydın gövdesi olur; kayıt bu mesaja bağlanır.</p>
      </div>
      {needsProject && (
        <Select label="Proje" required value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="Proje seçin" options={projects.map((p) => ({ value: p.id, label: p.title }))} />
      )}
      <Input label={to === 'approval' ? 'Ne yapılacak' : 'Başlık'} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      {to === 'question' && <Textarea label="Şıklar (satır başına bir tane, isteğe bağlı)" rows={3} value={options} onChange={(e) => setOptions(e.target.value)} />}
      {to === 'approval' && (
        <>
          <Select
            label="Tür"
            value={apType}
            onChange={(e) => setApType(e.target.value as 'push' | 'deploy' | 'silme')}
            options={[
              { value: 'push', label: 'Push' },
              { value: 'deploy', label: 'Dağıtım' },
              { value: 'silme', label: 'Silme' },
            ]}
          />
          <Textarea label="Etki" required rows={2} value={impact} onChange={(e) => setImpact(e.target.value)} />
          <Select label="Geri alınabilir mi" value={reversible} onChange={(e) => setReversible(e.target.value)} options={[{ value: 'yes', label: 'Evet' }, { value: 'no', label: 'Hayır' }]} />
        </>
      )}
      {error && (
        <p role="alert" className="subtle">
          {error}
        </p>
      )}
    </Modal>
  )
}
