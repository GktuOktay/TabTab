import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Download, Image as ImageIcon, Maximize2, Minimize2, Scan, Sun, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from './Button'
import { cx } from './cx'
import { useDyn } from './dyn'
import { isTypingTarget, useFullscreen } from './fullscreen'

const MIN = 0.25
const MAX = 12
const STEP = 1.25
const clamp = (s: number) => Math.min(MAX, Math.max(MIN, s))

interface View {
  s: number
  x: number
  y: number
}
const FIT: View = { s: 1, x: 0, y: 0 }

export interface DiagramViewerProps {
  /** `data:image/svg+xml` adresi (süzülmüş SVG). Yalnız `<img>` ile gösterilir; innerHTML yok. */
  src: string
  alt: string
  /** İndirilen dosyanın adı (uzantısız). */
  filename?: string
  className?: string
}

/**
 * Yakınlaştırma, kaydırma ve tam ekran destekli diyagram görüntüleyici.
 * Dönüşüm CSS değişkenleriyle (`--dv-x/y/s`, CSSOM) verilir; satır içi `style` özniteliği yoktur (CSP).
 * Klavye (odak içindeyken): F tam ekran, + / - yakınlaştır, 0 sığdır, 1 %100, oklar kaydır, Esc çık (kaplama kipinde).
 * Tekerlek: tam ekranda doğrudan yakınlaştırır; satır içinde Ctrl/⌘ ile (sayfa kaydırması bozulmasın).
 */
export function DiagramViewer({ src, alt, filename = 'diyagram', className }: DiagramViewerProps) {
  const [fsRef, fs] = useFullscreen<HTMLDivElement>()
  const stage = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const [view, setView] = useState<View>(FIT)
  const [light, setLight] = useState(true)
  const [ratio, setRatio] = useState<number | null>(null)

  useDyn(img, { '--dv-x': `${view.x}px`, '--dv-y': `${view.y}px`, '--dv-s': view.s })
  useDyn(stage, { '--dv-ar': ratio ? String(ratio) : null })

  // Sığdır: kaplama/tam ekran değişince ve yeni kaynakta (render sırasında durum ayarı).
  const key = `${fs.mode}\0${src}`
  const [seen, setSeen] = useState(key)
  if (seen !== key) {
    setSeen(key)
    setView(FIT)
  }

  const centerOf = (x0: number, y0: number) => {
    const r = stage.current?.getBoundingClientRect()
    return r ? { x: x0 - (r.left + r.width / 2), y: y0 - (r.top + r.height / 2) } : { x: 0, y: 0 }
  }
  /** İmleç (sahne merkezine göre) etrafında ölçeği değiştir. */
  const zoomAt = useCallback((factor: number, px = 0, py = 0) => {
    setView((v) => {
      const s = clamp(v.s * factor)
      const k = s / v.s
      return { s, x: px - (px - v.x) * k, y: py - (py - v.y) * k }
    })
  }, [])
  /** Gerçek (doğal) boyuta getir. */
  const actual = () => {
    const im = img.current
    const st = stage.current
    if (!im || !st || !im.naturalWidth || !im.naturalHeight) return setView(FIT)
    const box = st.getBoundingClientRect()
    const fit = Math.min(box.width / im.naturalWidth, box.height / im.naturalHeight)
    if (!fit) return setView(FIT)
    setView({ s: clamp(1 / fit), x: 0, y: 0 })
  }

  /* ---------- tekerlek (pasif olmayan dinleyici: preventDefault için) ---------- */
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!(fs.active || e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [fs.active, zoomAt])

  /* ---------- sürükleyerek kaydır + iki parmakla kıstırma ---------- */
  const pts = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const spread = () => {
    const [a, b] = [...pts.current.values()]
    return { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), mx: (a!.x + b!.x) / 2, my: (a!.y + b!.y) / 2 }
  }
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* yok sayılır */
    }
    if (pts.current.size === 2) pinch.current = spread().d
    setDragging(true)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pts.current.get(e.pointerId)
    if (!prev) return
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.current.size >= 2 && pinch.current !== null) {
      const { d, mx, my } = spread()
      if (pinch.current > 0 && d > 0) {
        const p = centerOf(mx, my)
        zoomAt(d / pinch.current, p.x, p.y)
      }
      pinch.current = d
      return
    }
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pts.current.delete(e.pointerId)
    if (pts.current.size < 2) pinch.current = null
    if (pts.current.size === 0) setDragging(false)
  }
  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (Math.abs(view.s - 1) > 0.01) setView(FIT)
    else {
      const p = centerOf(e.clientX, e.clientY)
      zoomAt(2, p.x, p.y)
    }
  }

  /* ---------- klavye ---------- */
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return
    const pan = (dx: number, dy: number) => setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
    const k = e.key
    if (k === 'f' || k === 'F') fs.toggle()
    else if (k === '+' || k === '=') zoomAt(STEP)
    else if (k === '-' || k === '_') zoomAt(1 / STEP)
    else if (k === '0') setView(FIT)
    else if (k === '1') actual()
    else if (k === 'ArrowLeft') pan(40, 0)
    else if (k === 'ArrowRight') pan(-40, 0)
    else if (k === 'ArrowUp') pan(0, 40)
    else if (k === 'ArrowDown') pan(0, -40)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  /* ---------- indirme ---------- */
  const save = (href: string, ext: string) => {
    const a = document.createElement('a')
    a.href = href
    a.download = `${filename}.${ext}`
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  }
  const [dlError, setDlError] = useState('')
  const downloadPng = () => {
    const im = img.current
    setDlError('')
    if (!im) return
    const w = im.naturalWidth || 1600
    const h = im.naturalHeight || Math.round(w * 0.6)
    const k = Math.min(3, Math.max(1, 2400 / Math.max(w, h)))
    try {
      const c = document.createElement('canvas')
      c.width = Math.round(w * k)
      c.height = Math.round(h * k)
      const g = c.getContext('2d')
      if (!g) throw new Error('canvas')
      g.fillStyle = '#ffffff'
      g.fillRect(0, 0, c.width, c.height)
      g.drawImage(im, 0, 0, c.width, c.height)
      c.toBlob((b) => {
        if (!b) return setDlError('PNG üretilemedi.')
        const url = URL.createObjectURL(b)
        save(url, 'png')
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
      }, 'image/png')
    } catch {
      setDlError('PNG üretilemedi.')
    }
  }

  const fsLabel = fs.active ? 'Tam ekrandan çık' : 'Tam ekran'
  const zoomed = view.s !== 1 || view.x !== 0 || view.y !== 0
  return (
    <div
      ref={fsRef}
      className={cx('dv-viewer', fs.active && 'dv-fs', light && 'dv-light', className)}
      data-fullscreen={fs.mode}
      role="group"
      aria-label={`${alt}: görüntüleyici`}
      aria-keyshortcuts="F + - 0"
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <div className="dv-tools" role="toolbar" aria-label="Diyagram araçları">
        <Button icon size="sm" variant="subtle" aria-label={fsLabel} title={`${fsLabel} (F)`} onClick={fs.toggle}>
          {fs.active ? <Minimize2 size={16} strokeWidth={1.75} aria-hidden="true" /> : <Maximize2 size={16} strokeWidth={1.75} aria-hidden="true" />}
        </Button>
        <Button icon size="sm" variant="subtle" aria-label="Yakınlaştır" title="Yakınlaştır (+)" onClick={() => zoomAt(STEP)}>
          <ZoomIn size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <Button icon size="sm" variant="subtle" aria-label="Uzaklaştır" title="Uzaklaştır (-)" onClick={() => zoomAt(1 / STEP)}>
          <ZoomOut size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <Button icon size="sm" variant="subtle" aria-label="Sığdır" title="Sığdır (0)" onClick={() => setView(FIT)}>
          <Scan size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <Button size="sm" variant="subtle" aria-label="%100" title="Gerçek boyut (1)" onClick={actual}>
          %100
        </Button>
        <Button icon size="sm" variant="subtle" aria-label="SVG indir" title="SVG indir" onClick={() => save(src, 'svg')}>
          <Download size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <Button icon size="sm" variant="subtle" aria-label="PNG indir" title="PNG indir" onClick={downloadPng}>
          <ImageIcon size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <Button icon size="sm" variant="subtle" aria-label="Açık zemin" aria-pressed={light} selected={light} title="Açık zemin" onClick={() => setLight((v) => !v)}>
          <Sun size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </div>
      <div
        ref={stage}
        className={cx('dv-stage', (fs.active || zoomed) && 'dv-grab', dragging && 'dv-dragging')}
        data-testid="dv-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
      >
        <img
          ref={img}
          className="dv-img"
          src={src}
          alt={alt}
          draggable={false}
          data-zoom={view.s.toFixed(2)}
          onLoad={(e) => {
            const { naturalWidth: w, naturalHeight: h } = e.currentTarget
            if (w && h) setRatio(w / h)
          }}
        />
      </div>
      {dlError && (
        <p role="alert" className="small dv-err">
          {dlError}
        </p>
      )}
    </div>
  )
}
