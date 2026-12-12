import { TabTabLineLogo } from '../../app/TabTabLineLogo'
import { COPY } from './loginCopy'
import { CARET, CONNECTORS, GUIDE, RULER, STOPS, VIEW_BOX } from './loginPanelGeometry'

/** /giris sol paneli: düz lacivert yüzey, sekme cetveli çizimi, başlık. Çizim tek role=img; içindeki metinler ayrıca duyurulmaz. */
export function AuthPanel() {
  return (
    <div className="auth-panel">
      <TabTabLineLogo className="lp-logo" />
      <div className="lp-stage">
        <svg className="lp-draw" viewBox={VIEW_BOX} role="img" aria-label={COPY.panelLabel}>
          <g className="lp-a-fade lp-d1">
            <path className="lp-tk" d={RULER.tick} />
            <path className="lp-tk2" d={RULER.tick2} />
            <path className="lp-base" d={RULER.base} />
          </g>
          <path className="lp-guide" d={GUIDE} />
          {STOPS.map((s) => (
            <g key={s.num} className={`lp-a-pop lp-d${s.markDelay}`}>
              <path className="lp-stopm" d={s.mark} />
              <text className="lp-num" x={s.x} y={9}>
                {s.num}
              </text>
            </g>
          ))}
          {CONNECTORS.map((c) => (
            <path
              key={c.d}
              className={['lp-ln', 'lp-a-draw', `lp-d${c.delay}`, c.accent && 'lp-acc', c.long && 'lp-a-long'].filter(Boolean).join(' ')}
              pathLength={1}
              d={c.d}
              transform={c.transform}
            />
          ))}
          {STOPS.map((s) => (
            <g key={s.title} className={`lp-a-show lp-d${s.delay}`}>
              <text className="lp-t" x={s.x} y={s.titleY}>
                {s.title}
              </text>
              <text className={s.accent ? 'lp-s lp-you' : 'lp-s'} x={s.x} y={s.titleY + 20}>
                {s.sub}
              </text>
            </g>
          ))}
          <rect className="lp-caret" {...CARET} />
        </svg>
      </div>
      <div className="lp-pitch">
        <p className="lp-title">
          <span>{COPY.panelTitle1}</span>
          <span>{COPY.panelTitle2}</span>
        </p>
        <p className="lp-text">{COPY.panelText}</p>
      </div>
    </div>
  )
}
