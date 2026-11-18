import { useEffect, useRef, useState } from 'react'
import { Check, CircleHelp, Bell, ShieldCheck, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { useFlagStore, type FlagChannel, type FlagItem } from './flags'
import { Button } from './Button'
import { cx } from './cx'
import { dyn } from './dyn'

const CHANNEL: Record<FlagChannel, { color: string; icon: LucideIcon }> = {
  soru: { color: 'teal', icon: CircleHelp },
  onay: { color: 'warning', icon: ShieldCheck },
  bildirim: { color: 'info', icon: Bell },
  basari: { color: 'success', icon: Check },
  hata: { color: 'danger', icon: TriangleAlert },
}

function FlagView({ flag }: { flag: FlagItem }) {
  const dismiss = useFlagStore((s) => s.dismiss)
  const life = useFlagStore((s) => s.lifeSeconds)
  const [leaving, setLeaving] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const { color, icon: Icon } = CHANNEL[flag.channel]

  const close = () => {
    clearTimeout(timer.current)
    setLeaving(true)
    timer.current = setTimeout(() => dismiss(flag.id), 200)
  }
  const arm = () => {
    clearTimeout(timer.current)
    if (!flag.urgent) timer.current = setTimeout(close, life * 1000)
  }
  // Gruplanınca (count değişince) süre yeniden başlar.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- arm/close yalnız flag ve life'a bağlı
  useEffect(() => { arm(); return () => clearTimeout(timer.current) }, [flag.createdAt, life, flag.urgent])

  return (
    <div
      className={cx('flag', `ch-${color}`, flag.urgent && 'urgent', leaving && 'out')}
      role={flag.urgent ? 'alert' : 'status'}
      ref={dyn({ '--life': `${life}s` })}
      onMouseEnter={() => clearTimeout(timer.current)}
      onMouseLeave={arm}
    >
      <span className="flag-ic">
        <Icon className="i" size={24} strokeWidth={1.75} aria-hidden="true" />
      </span>
      <div className="u-flex-1_padding-right-24">
        <b>
          {flag.title}
          {flag.count > 1 && <span className="grpn"> +{flag.count - 1}</span>}
        </b>
        {flag.description && <div className="subtle">{flag.description}</div>}
        {flag.actions.length > 0 && (
          <div className="acts">
            {flag.actions.map((a) => (
              <button
                key={a.label}
                type="button"
                onClick={() => {
                  a.onClick?.()
                  close()
                }}
              >
                {a.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <Button variant="subtle" size="sm" icon className="x" aria-label="Kapat" onClick={close}>
        <X size={14} strokeWidth={1.75} aria-hidden="true" />
      </Button>
      {!flag.urgent && <span key={flag.createdAt} className="timer" aria-hidden="true" />}
    </div>
  )
}

/** Sol alttaki flag yığını. AppShell bir kez yerleştirir. */
export function FlagHost() {
  const flags = useFlagStore((s) => s.flags)
  return (
    <div id="flags" aria-live="polite">
      {flags.map((f) => (
        <FlagView key={f.id} flag={f} />
      ))}
    </div>
  )
}
