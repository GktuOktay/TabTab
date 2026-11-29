import { useCallback, useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'
import { useFocusTrap } from './hooks'
import { useDyn } from './dyn'
import { cx } from './cx'
import { boxOf, findTourTarget, placeTour } from './tourLayout'
import './tour.css'

export interface TourStep {
  id: string
  /** Vurgulanacak öğenin CSS seçicisi. Yoksa, bulunamazsa ya da ekran dışındaysa adım ortada kart olarak gösterilir. */
  target?: string
  title: string
  /** Bir iki cümlelik açıklama. */
  body: string
  /** "Ne yaparsın" maddesi. */
  does?: string
  /** Grup adımlarında: her sayfa için bir satır. */
  list?: { label: string; text: string }[]
  /** Başlıkta küçük bir etiket (ör. kısayol) için isteğe bağlı ek içerik. */
  extra?: ReactNode
}

export type TourEnd = 'finish' | 'skip'

export interface TourProps {
  steps: TourStep[]
  open: boolean
  /** Son adımda "Başla" → 'finish'; "Atla" ya da Esc → 'skip'. */
  onClose: (reason: TourEnd) => void
  finishLabel?: string
  label?: string
}

/** Bağımlılıksız başlangıç turu: hedefi spotlight ile vurgular, yanında açıklama kartı gösterir. */
export function Tour(props: TourProps) {
  // Kapalıyken hiçbir şey çizilmez; her açılışta bileşen yeniden kurulur ve tur baştan başlar.
  return props.open ? <TourBody {...props} /> : null
}

function TourBody({ steps, onClose, finishLabel = 'Başla', label = 'Başlangıç turu' }: TourProps) {
  const [index, setIndex] = useState(0)
  const [tick, bump] = useReducer((n: number) => n + 1, 0)
  const pop = useRef<HTMLDivElement>(null)
  const hole = useRef<HTMLDivElement>(null)
  const nextBtn = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const bodyId = useId()
  const step = steps[Math.min(index, steps.length - 1)]
  const last = index >= steps.length - 1

  // Hedef tur öğesinin dışında ve zaten çizili: ölçüm render sırasında okunur; boyut/kaydırma olunca yeniden çizilir.
  void tick
  const target = step ? findTourTarget(step.target) : null
  const box = target ? boxOf(target) : null
  const place = placeTour(box, window.innerWidth, window.innerHeight)
  const centered = !box

  useLayoutEffect(() => {
    if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [target])

  useEffect(() => {
    let raf = 0
    const again = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(bump)
    }
    window.addEventListener('resize', again)
    window.addEventListener('scroll', again, true)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', again)
      window.removeEventListener('scroll', again, true)
    }
  }, [])

  const finish = useCallback(() => onClose('finish'), [onClose])
  const skip = useCallback(() => onClose('skip'), [onClose])
  const next = useCallback(() => (index >= steps.length - 1 ? finish() : setIndex(index + 1)), [index, steps.length, finish])
  const back = useCallback(() => setIndex((i) => Math.max(0, i - 1)), [])

  // Klavye: → ileri, ← geri, Esc atla. Düğmelerde Enter/Boşluk yerel davranışını korur.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        next()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        back()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        skip()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [next, back, skip])

  useFocusTrap(pop, true, () => nextBtn.current)
  useDyn(hole, { '--tr-x': box ? `${box.x}px` : null, '--tr-y': box ? `${box.y}px` : null, '--tr-w': box ? `${box.w}px` : null, '--tr-h': box ? `${box.h}px` : null })
  useDyn(pop, { '--tr-px': place ? `${place.x}px` : null, '--tr-py': place?.top != null ? `${place.top}px` : null, '--tr-pb': place?.bottom != null ? `${place.bottom}px` : null })

  if (!step) return null
  return createPortal(
    <div className="tour" data-tour-root="">
      <div className={cx('tour-veil', centered && 'solid')} aria-hidden="true" />
      <div ref={hole} className={cx('tour-hole', !centered && 'on')} aria-hidden="true" data-tour-hole="" />
      <div ref={pop} className={cx('tour-pop', place ? 'placed' : 'mid')} role="dialog" aria-modal="true" aria-label={label} aria-labelledby={titleId} aria-describedby={bodyId} data-tour-step={step.id}>
        <div className="tour-head">
          <span className="tour-count" aria-hidden="true">{index + 1}/{steps.length}</span>
          <Button size="sm" variant="subtle" onClick={skip}>Atla</Button>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <span className="sr-only">Adım {index + 1} / {steps.length}</span>
          <h2 id={titleId} className="tour-title">{step.title}</h2>
          <p id={bodyId} className="tour-body">{step.body}</p>
          {step.list && (
            <ul className="tour-list">
              {step.list.map((r) => (
                <li key={r.label}><b>{r.label}</b> <span>{r.text}</span></li>
              ))}
            </ul>
          )}
          {step.does && <p className="tour-does"><b>Ne yaparsın:</b> {step.does}</p>}
          {step.extra}
        </div>
        <div className="tour-foot">
          <ol className="tour-dots" aria-hidden="true">
            {steps.map((s, i) => (
              <li key={s.id} className={cx(i === index && 'on', i < index && 'done')} />
            ))}
          </ol>
          <div className="tour-btns">
            <Button size="sm" onClick={back} disabled={index === 0}>Geri</Button>
            <Button ref={nextBtn} size="sm" variant="primary" onClick={next}>{last ? finishLabel : 'İleri'}</Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
