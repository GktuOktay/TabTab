import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, GitCompareArrows, GripVertical, Network, Star } from 'lucide-react'
import { summarizeTyped, KIND_LABEL, type ChangeEntry, type Question, type QuestionOption, type TypedValue } from '@tabtab/domain'
import { Button, Checkbox, IconButton, buttonClass, DatePicker, Input, Radio, Textarea } from '../../ui'
import { fullDate, timeOfDay } from '../../mocks/format'
import { useResolvedLinks } from './hooks'
import { diagramLink, ghostFor, isTyped, kindOf, NONE, type InputState } from './answerInput'
import { bodyChoiceId, bodyChoicesOf, customIsMain, HELP_AS_ANSWER, HELP_WITH_CHOICE, hasSelection, MAX_OWN } from './bodyChoices'

// WP-12 (F-61..F-63): tür başına cevap girdileri, "diyagramda göster" bağı ve "cevabınla değiştirdim" kaydı.

export function OptionDiagramLink({ o }: { o: QuestionOption }) {
  if (!o.diagram) return null
  return (
    <Link className={buttonClass({ variant: 'ghost', size: 'sm', className: 'qa-diag' })} to={diagramLink(o.diagram)} aria-label={`${o.label} için diyagramda göster`}>
      <Network size={14} strokeWidth={1.75} aria-hidden="true" /> Diyagramda göster
    </Link>
  )
}

const Rec = () => (
  <span className="qa-rec">
    <Star size={12} strokeWidth={1.75} aria-hidden="true" /> Önerilen
  </span>
)

/* ---------- sıralama (sürükle + klavye) ---------- */

function RankingInput({ q, value, onChange, disabled }: { q: Question; value: TypedValue | null; onChange: (v: TypedValue) => void; disabled: boolean }) {
  const order = value?.kind === 'ranking' ? value.optionIds : q.options.map((o) => o.id)
  const byId = new Map(q.options.map((o) => [o.id, o]))
  const rec = q.recommendedValue?.kind === 'ranking' ? q.recommendedValue.optionIds : null
  const [grab, setGrab] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const listRef = useRef<HTMLOListElement>(null)
  const focusItem = (id: string) => requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-rid="${CSS.escape(id)}"]`)?.focus())

  const move = (id: string, to: number) => {
    const from = order.indexOf(id)
    const t = Math.max(0, Math.min(order.length - 1, to))
    if (from < 0 || from === t) return
    const next = order.filter((x) => x !== id)
    next.splice(t, 0, id)
    onChange({ kind: 'ranking', optionIds: next })
    setNote(`${byId.get(id)?.label ?? id}, ${t + 1}. sıraya taşındı`)
    focusItem(id)
  }

  const onKey = (e: React.KeyboardEvent<HTMLLIElement>, id: string, i: number) => {
    if (disabled || e.target !== e.currentTarget) return
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      setGrab(grab === id ? null : id)
      setNote(grab === id ? `${byId.get(id)?.label}, bırakıldı` : `${byId.get(id)?.label}, tutuldu: yön tuşlarıyla taşıyın, Boşluk ile bırakın`)
    } else if (e.key === 'Escape' && grab) {
      e.preventDefault()
      setGrab(null)
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const d = e.key === 'ArrowUp' ? -1 : 1
      if (grab === id || e.altKey) move(id, i + d)
      else {
        const nb = order[i + d]
        if (nb) focusItem(nb)
      }
    }
  }

  return (
    <div className="qa-rank-wrap">
      <p className="qa-muted" id={`rank-help-${q.id}`}>
        Sıralamak için öğeyi sürükleyin; klavyede öğeye odaklanıp <kbd>Boşluk</kbd> ile tutun, <kbd>↑</kbd> <kbd>↓</kbd> ile taşıyın, <kbd>Boşluk</kbd> ile bırakın. En üstteki ilk sıradır.
      </p>
      <ol ref={listRef} className="qa-rank" aria-label="Sıralama" aria-describedby={`rank-help-${q.id}`}>
        {order.map((id, i) => {
          const o = byId.get(id)
          if (!o) return null
          return (
            <li
              key={id}
              data-rid={id}
              className={grab === id ? 'qa-rank-item grab' : dragging === id ? 'qa-rank-item drag' : 'qa-rank-item'}
              tabIndex={disabled ? -1 : 0}
              aria-label={`${i + 1}. sıra: ${o.label}${grab === id ? ', tutuldu' : ''}`}
              aria-roledescription="sıralanabilir öğe"
              draggable={!disabled}
              onKeyDown={(e) => onKey(e, id, i)}
              onDragStart={(e) => {
                setDragging(id)
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', id)
              }}
              onDragOver={(e) => {
                if (dragging) e.preventDefault()
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragging) move(dragging, i)
                setDragging(null)
              }}
              onDragEnd={() => setDragging(null)}
            >
              <GripVertical size={16} strokeWidth={1.75} aria-hidden="true" />
              <span className="qa-rank-n">{i + 1}</span>
              <span className="qa-rank-label">
                {o.label}
                {rec && rec[i] === id && <Rec />}
              </span>
              <span className="qa-rank-btns">
                <IconButton size="sm" aria-label={`${o.label} yukarı taşı`} disabled={disabled || i === 0} onClick={() => move(id, i - 1)}>
                  <ArrowUp size={14} strokeWidth={1.75} aria-hidden="true" />
                </IconButton>
                <IconButton size="sm" aria-label={`${o.label} aşağı taşı`} disabled={disabled || i === order.length - 1} onClick={() => move(id, i + 1)}>
                  <ArrowDown size={14} strokeWidth={1.75} aria-hidden="true" />
                </IconButton>
              </span>
              <OptionDiagramLink o={o} />
            </li>
          )
        })}
      </ol>
      <span className="sr-only" role="status" aria-live="polite">
        {note}
      </span>
      {value === null && (
        <Button size="sm" variant="subtle" type="button" disabled={disabled} onClick={() => onChange({ kind: 'ranking', optionIds: order })}>
          Bu sırayı onayla
        </Button>
      )}
    </div>
  )
}

/* ---------- tür girdileri ---------- */

const specHint = (q: Question): string => {
  const s = q.typeSpec ?? {}
  switch (kindOf(q)) {
    case 'multi': {
      const parts = [s.min ? `en az ${s.min}` : '', s.max ? `en fazla ${s.max}` : ''].filter(Boolean)
      return parts.length ? `${parts.join(', ').replace(/^./, (c) => c.toUpperCase())} şık seçin.` : 'Bir ya da daha fazla şık seçin.'
    }
    case 'number':
      return [s.min !== undefined ? `En az ${s.min}` : '', s.max !== undefined ? `en fazla ${s.max}` : '', s.unit ? `birim: ${s.unit}` : ''].filter(Boolean).join(', ')
    case 'date':
      return [s.minDate ? `En erken ${s.minDate}` : '', s.maxDate ? `en geç ${s.maxDate}` : ''].filter(Boolean).join(', ')
    default:
      return ''
  }
}

/** Artı/eksi notları; boş değer için çıplak "+" ya da "−" yazılmaz. */
function OptionNotes({ pros, cons }: { pros: string; cons: string }) {
  if (!pros && !cons) return null
  return (
    <div className="qa-opt-notes">
      {pros && <span className="qa-pro">+ {pros}</span>}
      {cons && <span className="qa-con">− {cons}</span>}
    </div>
  )
}

/**
 * Tek seçimli sorunun şık radyoları: yapısal şıklar, yoksa soru metninden okunanlar (hiçbiri ön seçili gelmez), sonra "Hiçbiri, şöyle olsun".
 * Detay formu ve soru turu aynı bileşeni kullanır; metin "Kendi cevabım" alanındadır.
 */
export function ChoiceRadios({ q, choice, onPick, name, children }: { q: Question; choice: string; onPick: (id: string) => void; name: string; children?: React.ReactNode }) {
  const recIds = q.recommendedValue && 'optionIds' in q.recommendedValue ? q.recommendedValue.optionIds : q.recommendedValue?.kind === 'single' ? [q.recommendedValue.optionId] : []
  const body = bodyChoicesOf(q)
  return (
    <>
      {q.options.map((o) => (
        <div key={o.id} className={choice === o.id ? 'qa-opt sel' : 'qa-opt'}>
          <Radio
            name={name}
            value={o.id}
            checked={choice === o.id}
            onChange={() => onPick(o.id)}
            label={
              <span>
                {o.label}
                {(q.recommendedOptionId === o.id || recIds.includes(o.id)) && <Rec />}
              </span>
            }
          />
          <OptionNotes pros={o.pros} cons={o.cons} />
          <OptionDiagramLink o={o} />
        </div>
      ))}
      {body.map((o, i) => {
        const id = bodyChoiceId(i)
        return (
          <div key={id} className={choice === id ? 'qa-opt sel' : 'qa-opt'}>
            <Radio
              name={name}
              value={id}
              checked={choice === id}
              onChange={() => onPick(id)}
              label={
                <span>
                  {o.label}
                  {o.recommended && <Rec />}
                </span>
              }
            />
            <OptionNotes pros={o.pros} cons={o.cons} />
          </div>
        )
      })}
      {body.length > 0 && <p className="qa-muted">Şıklar soru metninden okundu.</p>}
      <div className={choice === NONE ? 'qa-opt sel' : 'qa-opt'}>
        <Radio name={name} value={NONE} checked={choice === NONE} onChange={() => onPick(NONE)} label="Hiçbiri, şöyle olsun" />
      </div>
      {children}
    </>
  )
}

/** Cevap girdisi: türe göre. Kontrollüdür; gönderme ve doğrulama üst bileşendedir. */
export function TypedInput({ q, state, onChange, disabled }: { q: Question; state: InputState; onChange: (patch: Partial<InputState>) => void; disabled: boolean }) {
  const kind = kindOf(q)
  const t = state.typed
  const set = (typed: TypedValue | null) => onChange({ typed })
  const hint = specHint(q)
  const recIds = q.recommendedValue && 'optionIds' in q.recommendedValue ? q.recommendedValue.optionIds : q.recommendedValue?.kind === 'single' ? [q.recommendedValue.optionId] : []
  const name = `q-${q.id}`

  if (kind === 'single') {
    return (
      <fieldset className="qa-opts" disabled={disabled}>
        <legend className="sr-only">Seçenekler</legend>
        <ChoiceRadios q={q} choice={state.choice} onPick={(choice) => onChange({ choice })} name={name} />
      </fieldset>
    )
  }

  if (kind === 'multi') {
    const sel = t?.kind === 'multi' ? t.optionIds : []
    const max = q.typeSpec?.max
    const toggle = (id: string, on: boolean) => set({ kind: 'multi', optionIds: on ? [...sel, id] : sel.filter((x) => x !== id) })
    return (
      <fieldset className="qa-opts" disabled={disabled}>
        <legend className="sr-only">Seçenekler (birden fazla seçilebilir)</legend>
        {hint && <p className="qa-muted">{hint}</p>}
        {q.options.map((o) => (
          <div key={o.id} className={sel.includes(o.id) ? 'qa-opt sel' : 'qa-opt'}>
            <Checkbox
              checked={sel.includes(o.id)}
              disabled={!sel.includes(o.id) && max !== undefined && sel.length >= max}
              onChange={(e) => toggle(o.id, e.target.checked)}
              label={
                <span>
                  {o.label}
                  {recIds.includes(o.id) && <Rec />}
                </span>
              }
            />
            {(o.pros || o.cons) && (
              <div className="qa-opt-notes">
                {o.pros && <span className="qa-pro">+ {o.pros}</span>}
                {o.cons && <span className="qa-con">− {o.cons}</span>}
              </div>
            )}
            <OptionDiagramLink o={o} />
          </div>
        ))}
      </fieldset>
    )
  }

  if (kind === 'yesno') {
    const v = t?.kind === 'yesno' ? t.value : null
    const rec = q.recommendedValue?.kind === 'yesno' ? q.recommendedValue.value : null
    return (
      <fieldset className="qa-opts" disabled={disabled}>
        <legend className="sr-only">Evet ya da hayır</legend>
        {([true, false] as const).map((b) => (
          <div key={String(b)} className={v === b ? 'qa-opt sel' : 'qa-opt'}>
            <Radio name={name} value={b ? 'yes' : 'no'} checked={v === b} onChange={() => set({ kind: 'yesno', value: b })} label={<span>{b ? 'Evet' : 'Hayır'}{rec === b && <Rec />}</span>} />
          </div>
        ))}
      </fieldset>
    )
  }

  if (kind === 'ranking') return <RankingInput q={q} value={t} onChange={(v) => set(v)} disabled={disabled} />

  if (kind === 'number') {
    const s = q.typeSpec ?? {}
    return (
      <div className="qa-num">
        <Input
          label="Sayı"
          type="number"
          inputMode="decimal"
          min={s.min}
          max={s.max}
          step={s.step ?? 'any'}
          value={t?.kind === 'number' ? String(t.value) : ''}
          disabled={disabled}
          help={hint}
          onChange={(e) => set(e.target.value === '' || !Number.isFinite(Number(e.target.value)) ? null : { kind: 'number', value: Number(e.target.value) })}
        />
        {s.unit && <span className="qa-unit" aria-hidden="true">{s.unit}</span>}
      </div>
    )
  }

  if (kind === 'date') {
    const s = q.typeSpec ?? {}
    return <DatePicker label="Tarih" min={s.minDate} max={s.maxDate} value={t?.kind === 'date' ? t.value : ''} disabled={disabled} help={hint} onChange={(e) => set(e.target.value ? { kind: 'date', value: e.target.value } : null)} />
  }

  // text
  return <Textarea label="Cevabınız" rows={4} maxLength={q.typeSpec?.max} value={t?.kind === 'text' ? t.value : ''} disabled={disabled} onChange={(e) => set(e.target.value.trim() ? { kind: 'text', value: e.target.value } : null)} />
}

/** Cevap girdisi + "Kendi cevabım" alanı (Tab hayaleti burada). Tipli türlerde değer girilince "Seçimi kaldır" çıkar. */
export function AnswerInputs({ q, state, onChange, disabled, tabOn }: { q: Question; state: InputState; onChange: (patch: Partial<InputState>) => void; disabled: boolean; tabOn: boolean }) {
  const ghost = tabOn ? ghostFor(q) : null
  const typedQ = isTyped(q)
  return (
    <>
      <p className="qa-kind">{KIND_LABEL[kindOf(q)]}</p>
      <TypedInput q={q} state={state} onChange={onChange} disabled={disabled} />
      {typedQ && state.typed !== null && (
        <Button size="sm" variant="subtle" type="button" disabled={disabled} onClick={() => onChange({ typed: null })}>
          Seçimi kaldır
        </Button>
      )}
      <Textarea
        label="Kendi cevabım"
        help={hasSelection(typedQ, state.choice, state.typed) ? HELP_WITH_CHOICE : HELP_AS_ANSWER}
        rows={3}
        maxLength={MAX_OWN}
        value={state.comment}
        onChange={(e) => onChange({ comment: e.target.value })}
        disabled={disabled}
        ghost={ghost?.text}
        onAcceptGhost={(text) => {
          if (ghost) onChange({ ...ghost.patch, comment: text })
        }}
      />
    </>
  )
}

/* ---------- verilen cevabın gösterimi ---------- */

export function AnswerValue({ q }: { q: Question }) {
  const a = q.answer
  if (!a) return null
  const v = a.value
  if (v?.kind === 'ranking') {
    const label = (id: string) => q.options.find((o) => o.id === id)?.label ?? id
    return (
      <ol className="qa-rank-done" aria-label="Verilen sıralama">
        {v.optionIds.map((id) => (
          <li key={id}>{label(id)}</li>
        ))}
      </ol>
    )
  }
  if (v) return <>{summarizeTyped(v, q.options, q.typeSpec)}</>
  const opt = q.options.find((o) => o.id === a.optionId)
  if (!opt && customIsMain(q)) return <>{a.custom}</>
  return <>{opt ? opt.label : 'Hiçbiri, şöyle olsun'}</>
}

/* ---------- "cevabınla değiştirdim" ---------- */

function ChangeRow({ c }: { c: ChangeEntry }) {
  const links = useResolvedLinks([c.ref])
  const l = links[0]
  return (
    <li>
      <span className="qa-chg-type">{c.type}</span>{' '}
      {l ? (
        <Link to={l.to} className="qa-chg-ref">
          {l.key}
        </Link>
      ) : (
        <code className="qa-chg-ref">{c.ref}</code>
      )}{' '}
      <span>{c.summary}</span>
      {(c.before !== undefined || c.after !== undefined) && (
        <div className="qa-chg-diff" aria-label="Fark">
          {c.before !== undefined && <del>{c.before}</del>}
          {c.before !== undefined && c.after !== undefined && <span aria-hidden="true"> → </span>}
          {c.after !== undefined && <ins>{c.after}</ins>}
        </div>
      )}
    </li>
  )
}

/** Cevabın altında: ajanın cevaba dayanarak neyi değiştirdiği ve bağlı kayıtların fark özeti. */
export function ChangeReports({ q }: { q: Question }) {
  const reports = q.changeReports ?? []
  if (!reports.length) return null
  return (
    <section className="qa-changes" aria-label="Cevabınla değiştirdim">
      <h4>
        <GitCompareArrows size={14} strokeWidth={1.75} aria-hidden="true" /> Cevabınla değiştirdim
      </h4>
      {reports.map((r) => (
        <div key={r.id} className="qa-change">
          <p>{r.summary}</p>
          {r.changes.length > 0 && (
            <ul>
              {r.changes.map((c, i) => (
                <ChangeRow key={`${c.ref}-${i}`} c={c} />
              ))}
            </ul>
          )}
          <p className="qa-muted">
            {r.by} · {fullDate(r.at)} {timeOfDay(r.at)}
          </p>
        </div>
      ))}
    </section>
  )
}
