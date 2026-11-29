import { createElement, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { Button, EmptyState, Input, PageHeader, cx } from '../../ui'
import { PageGuideButton } from '../tour/PageGuideButton'
import { useTour } from '../tour/tourStore'
import { SETUP_DONE_KEY } from '../setup/setupText'
import { iconOf } from './icons'
import { GUIDES } from './guides'
import { Markdown } from './markdown'
import { searchGuides } from './search'
import './help.css'

function GuideIcon({ name, size }: { name: string; size: number }) {
  return createElement(iconOf(name), { size, strokeWidth: 1.75, 'aria-hidden': 'true' })
}

/** Kurulum tamamlanmadıysa (sihirbazdan gelinmiş olabilir) sihirbaza dönüş bağlantısı. */
function setupPending(): boolean {
  try {
    return localStorage.getItem(SETUP_DONE_KEY) !== '1'
  } catch {
    return true
  }
}

/** /yardim ve /yardim/:slug[#çapa]: kılavuzları gösterir (sol içindekiler, kılavuz içinde arama, çapa bağlantıları). */
export function HelpPage() {
  const { slug } = useParams()
  const { hash } = useLocation()
  const [query, setQuery] = useState('')
  const startTour = useTour((s) => s.start)
  const content = useRef<HTMLDivElement>(null)
  const guide = GUIDES.find((g) => g.slug === slug)
  const hits = useMemo(() => searchGuides(GUIDES, query), [query])
  const searching = query.trim().length > 0

  // Çapa varsa o başlığa, yoksa sayfa başına kaydır (kaydırılan öğe `.main`'dir, pencere değil).
  useEffect(() => {
    if (searching) return
    const id = decodeURIComponent(hash.replace(/^#/, ''))
    const el = id ? document.getElementById(id) : null
    if (el) {
      // Kapalı "Teknik ayrıntı" bölümünün içindeki bir başlığa gidiliyorsa bölümü aç.
      for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' })
      el.focus({ preventScroll: true })
    } else {
      const main = content.current?.closest('.main')
      if (main) main.scrollTop = 0
    }
  }, [slug, hash, searching])

  return (
    <>
      <PageHeader title="Yardım" meta={<PageGuideButton id="yardim" />} description="Her şey sade anlatılır: ne işe yarar, ne yapmalısın." actions={<Button onClick={startTour}><Compass size={16} strokeWidth={1.75} aria-hidden="true" /> Başlangıç turunu başlat</Button>} />
      {setupPending() && <p className="subtle"><Link to="/baslangic">Kuruluma dön</Link></p>}
      <div className="help">
        <nav className="help-toc" aria-label="Yardım içindekiler">
          <Input label="Yardımda ara" type="search" value={query} placeholder="ör. passkey, token, yedek" onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
          <ul className="help-guides">
            {GUIDES.map((g) => {
              const current = !searching && g.slug === slug
              return (
                <li key={g.slug}>
                  <Link className={cx('help-guide', current && 'on')} to={`/yardim/${g.slug}`} aria-current={current ? 'page' : undefined} onClick={() => setQuery('')}>
                    <GuideIcon name={g.icon} size={16} />
                    <span>{g.title}</span>
                  </Link>
                  {current && (
                    <ul className="help-sections">
                      {g.sections.filter((s) => s.level === 2).map((s) => (
                        <li key={s.id}>
                          <Link to={`/yardim/${g.slug}#${s.id}`}>{s.heading}</Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        </nav>
        <div className="help-body" ref={content}>
          {searching ? (
            hits.length === 0 ? (
              <EmptyState title="Sonuç yok" description="Başka bir sözcükle deneyin ya da soldaki kılavuzlara göz atın." />
            ) : (
              <section aria-label="Arama sonuçları">
                <p className="subtle" role="status">{hits.length} sonuç</p>
                <ul className="help-hits">
                  {hits.map((h) => (
                    <li key={`${h.slug}#${h.id}`}>
                      <Link to={`/yardim/${h.slug}#${h.id}`} onClick={() => setQuery('')}>
                        <b>{h.heading}</b>
                        <span className="help-hit-guide">{h.guide}</span>
                      </Link>
                      {h.snippet && <p className="subtle small">{h.snippet}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )
          ) : !slug ? (
            <section aria-label="Kılavuzlar">
              <ul className="help-cards">
                {GUIDES.map((g) => (
                  <li key={g.slug}>
                    <Link className="help-card" to={`/yardim/${g.slug}`}>
                      <span className="help-card-ic"><GuideIcon name={g.icon} size={24} /></span>
                      <b>{g.title}</b>
                      <span className="subtle">{g.summary}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : guide ? (
            <article aria-label={guide.title}>
              <Markdown blocks={guide.blocks} />
            </article>
          ) : (
            <EmptyState title="Yardım sayfası bulunamadı" description="Soldaki listeden bir kılavuz seçin." />
          )}
        </div>
      </div>
    </>
  )
}
