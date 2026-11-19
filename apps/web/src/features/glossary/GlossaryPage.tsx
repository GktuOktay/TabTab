import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BookA } from 'lucide-react'
import { useCustomerView } from '../../data'
import { useScope } from '../../mocks/scope'
import { Button, EmptyState, PageHeader, Skeleton } from '../../ui'
import { glossaryApi, type GlossaryApi, type GlossaryTermT } from './glossaryApi'
import '../insight/insight.css'

// Sözlük (F-85): proje terimleri, tanım, takma adlar ve bağlantılar; aranabilir. Terimler belgelerde ipucuyla vurgulanır.
// Tüm metinler düz metin olarak çizilir; bağlantı yalnız uygulama içi yol ya da http(s) olabilir.

const safeHref = (h: string): { internal: boolean; href: string } | null => {
  if (/^\/(?!\/)\S*$/.test(h)) return { internal: true, href: h }
  try {
    const u = new URL(h)
    return u.protocol === 'http:' || u.protocol === 'https:' ? { internal: false, href: u.href } : null
  } catch {
    return null
  }
}

interface Draft {
  id: string | null
  term: string
  definition: string
  aliases: string
  linkLabel: string
  linkHref: string
}
const EMPTY: Draft = { id: null, term: '', definition: '', aliases: '', linkLabel: '', linkHref: '' }

export function GlossaryPage({ api = glossaryApi() }: { api?: GlossaryApi }) {
  const customerView = useCustomerView()
  const { projects, single } = useScope()
  // Derin bağlantı: ?p=<proje> o projenin sözlüğünü açar (yalnız görünür projelerden biriyse).
  const [params] = useSearchParams()
  const linked = params.get('p') ?? ''
  const [picked, setPicked] = useState('')
  const project = single ?? (picked || (projects.some((x) => x.id === linked) ? linked : '') || projects[0]?.id || '')
  const [q, setQ] = useState('')
  const [items, setItems] = useState<GlossaryTermT[] | undefined>(undefined)
  const [tick, setTick] = useState(0)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (customerView || !project) return undefined
    let live = true
    void api.list({ project, q: q.trim() || undefined }).then((r) => {
      if (!live) return
      if (r.ok) setItems(r.data)
      else setErr(r.reason)
    })
    return () => {
      live = false
    }
  }, [api, project, q, tick, customerView])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    const aliases = draft.aliases.split(',').map((a) => a.trim()).filter(Boolean)
    const links = draft.linkHref.trim() ? [{ label: draft.linkLabel.trim() || draft.linkHref.trim(), href: draft.linkHref.trim() }] : []
    const r = draft.id
      ? await api.patch(draft.id, { term: draft.term, definition: draft.definition, aliases, links })
      : await api.add({ projectId: project, term: draft.term, definition: draft.definition, aliases, links })
    if (!r.ok) return setErr(r.reason)
    setDraft(EMPTY)
    setTick((t) => t + 1)
  }
  const remove = async (t: GlossaryTermT) => {
    setErr('')
    const r = await api.remove(t.id)
    if (!r.ok) return setErr(r.reason)
    setTick((t0) => t0 + 1)
  }
  const edit = (t: GlossaryTermT) => setDraft({ id: t.id, term: t.term, definition: t.definition, aliases: t.aliases.join(', '), linkLabel: t.links[0]?.label ?? '', linkHref: t.links[0]?.href ?? '' })
  const shown = useMemo(() => items ?? [], [items])

  return (
    <>
      <PageHeader crumbs={[{ label: 'Bilgi' }, { label: 'Sözlük' }]} title="Sözlük" description="Projenin terimleri: tanım, takma adlar ve bağlantılar. Belgelerde terimlerin üzerine gelince tanım görünür." />
      {customerView ? (
        <EmptyState title="Sözlük müşteri görünümünde gizli" />
      ) : projects.length === 0 ? (
        <EmptyState icon={BookA} title="Proje yok" description="Önce bir proje oluşturun." />
      ) : (
        <>
          <div className="ins-bar" role="search">
            {!single && (
              <label>
                Proje{' '}
                <select aria-label="Proje" value={project} onChange={(e) => { setPicked(e.target.value); setItems(undefined) }}>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.title}</option>
                  ))}
                </select>
              </label>
            )}
            <input type="search" aria-label="Sözlükte ara" placeholder="Terim, takma ad ya da tanımda ara" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
          </div>
          <form className="gl-form" aria-label={draft.id ? 'Terimi düzenle' : 'Yeni terim'} onSubmit={(e) => void submit(e)}>
            <input aria-label="Terim" placeholder="Terim" required maxLength={80} value={draft.term} onChange={(e) => setDraft({ ...draft, term: e.target.value })} />
            <textarea aria-label="Tanım" placeholder="Tanım" required rows={2} maxLength={1000} value={draft.definition} onChange={(e) => setDraft({ ...draft, definition: e.target.value })} />
            <input aria-label="Takma adlar" placeholder="Takma adlar (virgülle ayırın)" value={draft.aliases} onChange={(e) => setDraft({ ...draft, aliases: e.target.value })} />
            <input aria-label="Bağlantı etiketi" placeholder="Bağlantı etiketi (isteğe bağlı)" maxLength={80} value={draft.linkLabel} onChange={(e) => setDraft({ ...draft, linkLabel: e.target.value })} />
            <input aria-label="Bağlantı adresi" placeholder="/belgeler/… ya da https://…" maxLength={300} value={draft.linkHref} onChange={(e) => setDraft({ ...draft, linkHref: e.target.value })} />
            <div className="ins-bar">
              <Button type="submit" variant="primary" size="sm" disabled={!project || !draft.term.trim() || !draft.definition.trim()}>{draft.id ? 'Güncelle' : 'Terim ekle'}</Button>
              {draft.id && <Button size="sm" onClick={() => setDraft(EMPTY)}>Vazgeç</Button>}
              {err && <span role="alert" className="small">{err}</span>}
            </div>
          </form>
          {items === undefined ? (
            <Skeleton lines={3} />
          ) : shown.length === 0 ? (
            <EmptyState icon={BookA} title={q ? 'Eşleşen terim yok' : 'Sözlük boş'} description="Eklenen terimler belgelerde ipucuyla vurgulanır." />
          ) : (
            <ul className="gl-list" aria-label="Terimler">
              {shown.map((t) => (
                <li key={t.id} className="gl-item" aria-label={t.term}>
                  <div className="ins-head">
                    <b>{t.term}</b>
                    {t.aliases.length > 0 && <span className="small">({t.aliases.join(', ')})</span>}
                  </div>
                  <p className="ins-line">{t.definition}</p>
                  {t.links.length > 0 && (
                    <p className="ins-links">
                      {t.links.map((l) => {
                        const h = safeHref(l.href)
                        if (!h) return <span key={l.href}>{l.label}</span>
                        return h.internal ? (
                          <Link key={l.href} to={h.href}>{l.label}</Link>
                        ) : (
                          <a key={l.href} href={h.href} target="_blank" rel="noopener noreferrer">{l.label}</a>
                        )
                      })}
                    </p>
                  )}
                  <div className="ins-bar">
                    <Button size="sm" onClick={() => edit(t)}>Düzenle</Button>
                    <Button size="sm" onClick={() => void remove(t)}>Sil</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  )
}
