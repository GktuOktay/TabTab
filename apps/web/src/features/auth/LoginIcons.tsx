/** /giris simgeleri (16x16, çizgi): ⇥ giriş, passkey, kilit. Hepsi aria-hidden; renk currentColor. */
const base = { className: 'auth-icon', viewBox: '0 0 16 16', 'aria-hidden': true, focusable: 'false' } as const

export function TabIcon() {
  return (
    <svg {...base}>
      <path d="M2 8H10M7 5L10 8L7 11M13.5 5V11" />
    </svg>
  )
}

export function PasskeyIcon() {
  return (
    <svg {...base}>
      <circle cx="5" cy="8" r="2.75" />
      <path d="M7.75 8H14M11.5 8V10.5M14 8V10" />
    </svg>
  )
}

export function LockIcon() {
  return (
    <svg {...base}>
      <rect x="3" y="7" width="10" height="6.5" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  )
}
