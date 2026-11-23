import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Check } from 'lucide-react'

// Kurulum sihirbazının satır içi SVG çizimleri ve adım göstergesi. Yalnız tasarım belirteçleri (açık/koyu otomatik); ek bağımlılık yok.
// Çizimler süstür: erişilebilir ad `role="img"` + `aria-label` ile verilir ya da `aria-hidden` kalır.

function Art({ label, children, viewBox = '0 0 240 120' }: { label?: string; children: ReactNode; viewBox?: string }) {
  return (
    <svg className="sw-art" viewBox={viewBox} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {children}
    </svg>
  )
}

/** Karşılama: bir pencere, içinde tik, çevresinde ışıltılar. */
export function WelcomeArt() {
  return (
    <Art>
      <rect className="a-surface" x="50" y="14" width="140" height="92" rx="10" />
      <rect className="a-brand" x="50" y="14" width="140" height="20" rx="10" />
      <rect className="a-brand" x="50" y="24" width="140" height="10" />
      <circle className="a-dot" cx="64" cy="24" r="3" />
      <circle className="a-dot" cx="75" cy="24" r="3" />
      <circle className="a-dot" cx="86" cy="24" r="3" />
      <circle className="a-ok" cx="120" cy="70" r="22" />
      <path className="a-tick" d="M109 70l8 8 15-17" />
      <rect className="a-line" x="152" y="56" width="30" height="5" rx="2.5" />
      <rect className="a-line" x="152" y="68" width="22" height="5" rx="2.5" />
      <rect className="a-line" x="152" y="80" width="26" height="5" rx="2.5" />
      <path className="a-spark" d="M26 30l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
      <path className="a-spark b" d="M208 78l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
      <circle className="a-spark" cx="214" cy="30" r="3" />
      <circle className="a-spark b" cx="30" cy="92" r="3" />
    </Art>
  )
}

/** Kurulum kodu: sunucu terminali, imleç ve kod satırı. */
export function TerminalArt() {
  return (
    <Art>
      <rect className="a-term" x="20" y="12" width="200" height="96" rx="10" />
      <circle className="a-dot r" cx="36" cy="26" r="3.5" />
      <circle className="a-dot y" cx="48" cy="26" r="3.5" />
      <circle className="a-dot g" cx="60" cy="26" r="3.5" />
      <text className="a-mono" x="32" y="55">$ ./stack tabtab logs…</text>
      <text className="a-mono dim" x="32" y="73">kurulum kodu:</text>
      <rect className="a-code" x="32" y="80" width="118" height="18" rx="4" />
      <text className="a-mono code" x="40" y="93">a1b2c-d3e4f-…</text>
      <rect className="a-cursor" x="156" y="82" width="7" height="14" />
    </Art>
  )
}

/** Yedek: veritabanı → kilit → klasör. */
export function BackupArt() {
  return (
    <Art viewBox="0 0 280 110">
      <g transform="translate(18 26)">
        <ellipse className="a-brand" cx="26" cy="10" rx="24" ry="9" />
        <path className="a-surface-s" d="M2 10v44c0 5 11 9 24 9s24-4 24-9V10c0 5-11 9-24 9S2 15 2 10z" />
        <path className="a-line-s" d="M2 30c0 5 11 9 24 9s24-4 24-9M2 44c0 5 11 9 24 9s24-4 24-9" />
      </g>
      <path className="a-arrow" d="M80 55h38M112 49l7 6-7 6" />
      <g transform="translate(124 28)">
        <circle className="a-ok" cx="20" cy="27" r="26" />
        <rect className="a-lock" x="9" y="24" width="22" height="18" rx="4" />
        <path className="a-lock-s" d="M13 24v-5a7 7 0 0114 0v5" />
        <circle className="a-lockdot" cx="20" cy="33" r="2.5" />
      </g>
      <path className="a-arrow" d="M178 55h38M210 49l7 6-7 6" />
      <g transform="translate(222 30)">
        <path className="a-folder" d="M2 8a5 5 0 015-5h12l5 6h25a5 5 0 015 5v32a5 5 0 01-5 5H7a5 5 0 01-5-5z" />
        <text className="a-mono sm" x="12" y="42">.age</text>
      </g>
      <text className="a-cap" x="44" y="100" textAnchor="middle">TabTab</text>
      <text className="a-cap" x="144" y="100" textAnchor="middle">age şifreler</text>
      <text className="a-cap" x="249" y="100" textAnchor="middle">/backups</text>
    </Art>
  )
}

/** Veri aktarımı: iki kutu ve ok. */
export function ImportArt() {
  return (
    <Art viewBox="0 0 240 100">
      <rect className="a-surface-s" x="14" y="22" width="64" height="56" rx="8" />
      <rect className="a-line" x="24" y="34" width="44" height="6" rx="3" />
      <rect className="a-line" x="24" y="46" width="34" height="6" rx="3" />
      <rect className="a-line" x="24" y="58" width="40" height="6" rx="3" />
      <path className="a-arrow" d="M92 50h56M142 43l8 7-8 7" />
      <rect className="a-brand" x="162" y="22" width="64" height="56" rx="8" />
      <path className="a-tick" d="M180 50l9 9 17-19" />
    </Art>
  )
}

/** Penpot: renkli şekiller ve bağlantı. */
export function PenpotArt() {
  return (
    <Art viewBox="0 0 240 100">
      <rect className="a-surface-s" x="20" y="14" width="200" height="72" rx="10" />
      <circle className="a-brand" cx="62" cy="48" r="16" />
      <rect className="a-ok" x="92" y="32" width="32" height="32" rx="6" />
      <path className="a-warnfill" d="M150 64l16-32 16 32z" />
      <path className="a-arrow" d="M30 76h40" />
      <circle className="a-spark" cx="204" cy="26" r="3" />
    </Art>
  )
}

/** Kutlama: renkli konfeti parçaları (konum/renk CSS'te `nth-child` ile; hareket azaltma tercihinde durağan). */
export function Confetti() {
  return (
    <div className="sw-confetti" aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) => <i key={i} className="sw-conf" />)}
    </div>
  )
}

/** Büyük, onaylı rozet (bitti ekranı). */
export function DoneBadge() {
  return (
    <svg className="sw-done-badge" viewBox="0 0 96 96" aria-hidden="true">
      <circle className="a-ok" cx="48" cy="48" r="40" />
      <circle className="a-ring" cx="48" cy="48" r="44" />
      <path className="a-tick big" d="M30 49l13 13 24-27" />
    </svg>
  )
}

export interface StepperItem {
  key: string
  label: string
  Icon: LucideIcon
}

/** Adım ikonlu ilerleme göstergesi: tamamlanan adım tik, geçerli adım vurgulu. */
export function Stepper({ items, current, label = 'İlerleme' }: { items: StepperItem[]; current: string; label?: string }) {
  const idx = items.findIndex((i) => i.key === current)
  return (
    <ol className="sw-stepper" aria-label={label}>
      {items.map((it, i) => {
        const state = i < idx ? 'done' : i === idx ? 'cur' : 'todo'
        return (
          <li key={it.key} className={`sw-st ${state}`} aria-current={state === 'cur' ? 'step' : undefined}>
            <span className="sw-st-ic" aria-hidden="true">{state === 'done' ? <Check size={16} strokeWidth={2.5} /> : <it.Icon size={16} strokeWidth={1.75} />}</span>
            <span className="sw-st-t">{it.label}</span>
            <span className="sr-only">{state === 'done' ? ', tamamlandı' : state === 'cur' ? ', şu anki adım' : ''}</span>
          </li>
        )
      })}
    </ol>
  )
}
