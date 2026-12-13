import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, Trash2 } from 'lucide-react'
import { DATA_SOURCE } from '../../repo'
import { Button, Input, Select } from '../../ui'
import { penpotApi, safeHref, type PenpotApi, type PenpotLinkT, type PenpotRecordTypeT } from './penpotApi'
import './penpot.css'

// WP-9: kayda bağlı Penpot tasarımları (kart önizlemesi) ve bağlantı ekleme. Önizleme sunucuda alınır; küçük resim aynı origin'den gelir.

export interface PenpotOption {
  id: string
  label: string
}

const ERR_422 = "Adres geçersiz ya da kurulumdaki Penpot'a ait değil."

const useApi = (api?: PenpotApi): PenpotApi | null => api ?? (DATA_SOURCE === 'http' ? penpotApi() : null)

function useLinks(a: PenpotApi | null, recordType: PenpotRecordTypeT, recordId: string) {
  const [links, setLinks] = useState<PenpotLinkT[]>([])
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!a) return
    let live = true
    void a.list(recordType, recordId).then((r) => live && r.ok && setLinks(r.data))
    return () => {
      live = false
    }
  }, [a, recordType, recordId, tick])
  return { links, reload: useCallback(() => setTick((t) => t + 1), []) }
}

export function PenpotCard({ link, label, onRemove }: { link: PenpotLinkT; label?: string | undefined; onRemove?: (() => void) | undefined }) {
  const href = safeHref(link.url)
  const title = link.meta.boardName ?? link.meta.fileName ?? 'Penpot dosyası'
  const sub = [link.meta.boardName ? link.meta.fileName : null, link.meta.pageName].filter(Boolean).join(' · ')
  return (
    <li className="pp-card" aria-label={`Penpot: ${title}`}>
      {link.thumbnailUrl ? <img className="pp-thumb" src={link.thumbnailUrl} alt={`${title} önizlemesi`} loading="lazy" /> : <div className="pp-thumb pp-none" aria-hidden="true">Penpot</div>}
      <div className="pp-body">
        <b className="pp-title">{title}</b>
        {sub && <span className="pp-sub">{sub}</span>}
        {label && <span className="pp-sub">{label}</span>}
        {link.meta.status === 'unavailable' && <span className="pp-warn">Önizleme alınamadı; bağlantı yine de çalışır.</span>}
        {link.meta.stale && <span className="pp-warn">Önizleme güncel olmayabilir.</span>}
        <span className="pp-actions">
          {href && (
            <a href={href} target="_blank" rel="noopener noreferrer">
              Tasarımda göster <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" />
            </a>
          )}
          {onRemove && (
            <button type="button" className="pp-x" aria-label={`Penpot bağlantısını kaldır: ${title}`} onClick={onRemove}>
              <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </span>
      </div>
    </li>
  )
}

interface Props {
  recordType: PenpotRecordTypeT
  recordId: string
  /** Diyagram düğümü (`node:<id>`) ya da tek bir çıpa; verilmezse yalnız kaydın kendi bağlantıları (çıpasızlar). */
  anchor?: string | undefined
  /** Soru seçenekleri: bağlantı bir seçeneğe iliştirilebilir ("tasarımda göster"). */
  options?: PenpotOption[] | undefined
  /** Müşteri görünümü: hiçbir şey çizilmez. */
  hidden?: boolean | undefined
  /** Arşivli proje (spec-0018): bağlantılar görünür, ekleme formu ve kaldırma çizilmez. */
  readOnly?: boolean | undefined
  heading?: string | undefined
  api?: PenpotApi | undefined
}

export function PenpotLinks({ recordType, recordId, anchor, options, hidden, readOnly, heading = 'Penpot tasarımları', api }: Props) {
  const a = useApi(api)
  const { links, reload } = useLinks(a, recordType, recordId)
  const [url, setUrl] = useState('')
  const [opt, setOpt] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (!a || hidden) return null

  const shown = links.filter((l) => (anchor !== undefined ? l.anchor === anchor : options ? true : l.anchor === null))
  const optLabel = (l: PenpotLinkT) => (l.anchor?.startsWith('option:') ? options?.find((o) => `option:${o.id}` === l.anchor)?.label : undefined)
  const add = async () => {
    if (!url.trim()) return
    setBusy(true)
    setErr('')
    const anch = anchor ?? (opt ? `option:${opt}` : undefined)
    const r = await a.add({ recordType, recordId, url: url.trim(), ...(anch ? { anchor: anch } : {}) })
    setBusy(false)
    if (!r.ok) return setErr(r.status === 422 ? ERR_422 : r.reason)
    setUrl('')
    setOpt('')
    reload()
  }
  return (
    <section className="pp-sec" aria-label={heading}>
      <h3 className="pp-h">{heading}</h3>
      {shown.length > 0 && (
        <ul className="pp-list">
          {shown.map((l) => {
            const o = optLabel(l)
            return (
              <PenpotCard
                key={l.id}
                link={l}
                label={o ? `Seçenek: ${o}` : undefined}
                onRemove={readOnly ? undefined : async () => {
                  if ((await a.remove(l.id)).ok) reload()
                }}
              />
            )
          })}
        </ul>
      )}
      {!readOnly && <form
        className="pp-form"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <Input aria-label="Penpot adresi" placeholder="Penpot dosya ya da pano adresini yapıştırın" value={url} onChange={(e) => setUrl(e.target.value)} disabled={busy} />
        {options && options.length > 0 && (
          <Select aria-label="Seçenek (isteğe bağlı)" value={opt} onChange={(e) => setOpt(e.target.value)} disabled={busy} placeholder="Soruya bağla" options={options.map((o) => ({ value: o.id, label: o.label }))} />
        )}
        <Button type="submit" size="sm" disabled={busy || !url.trim()}>
          Bağla
        </Button>
      </form>}
      {err && (
        <p role="alert" className="pp-err">
          {err}
        </p>
      )}
    </section>
  )
}

/** Sohbet mesajındaki Penpot adresleri için önizleme kartı: metinde `file-id=` varsa bağlantıyı (yoksa) otomatik ekler ve kartı gösterir. */
export function PenpotMessageCards({ messageId, text, api }: { messageId: string; text: string; api?: PenpotApi | undefined }) {
  const a = useApi(api)
  const has = text.includes('file-id=')
  const [links, setLinks] = useState<PenpotLinkT[]>([])
  useEffect(() => {
    if (!a || !has) return
    let live = true
    void (async () => {
      const cur = await a.list('chat_message', messageId)
      if (!cur.ok || !live) return
      if (cur.data.length > 0) return setLinks(cur.data)
      // Sunucu adresin yapılandırılmış Penpot'a ait olduğunu doğrular; olmayanlar sessizce atlanır.
      const urls = [...new Set(text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [])].filter((u) => u.includes('file-id=')).slice(0, 3)
      for (const u of urls) await a.add({ recordType: 'chat_message', recordId: messageId, url: u })
      const again = await a.list('chat_message', messageId)
      if (again.ok && live) setLinks(again.data)
    })()
    return () => {
      live = false
    }
  }, [a, has, messageId, text])
  if (!a || links.length === 0) return null
  return (
    <ul className="pp-list pp-msg" aria-label="Penpot önizlemeleri">
      {links.map((l) => (
        <PenpotCard key={l.id} link={l} />
      ))}
    </ul>
  )
}
