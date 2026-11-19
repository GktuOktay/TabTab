import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useSavedViews } from '../../data'
import type { SavedViewListKey } from '../../repo'
import { Button, Input, Modal, Popover, pushFlag } from '../../ui'

/**
 * WP-15: liste toolbar'ında "Görünümü kaydet" ve kayıtlı görünümler menüsü. Kaydedilen şey adres çubuğundaki query
 * string'idir (süzgeç, sıralama, gruplama); uygulanınca aynı liste rotasına bu parametrelerle dönülür.
 */
export function SavedViewsMenu({ list }: { list: SavedViewListKey }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { items, error, create, remove } = useSavedViews(list)
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const close = () => {
    setSaving(false)
    setName('')
    setFormError(null)
  }

  const save = async () => {
    const label = name.trim()
    if (!label || busy) return
    setBusy(true)
    const r = await create({ list, label, query: location.search })
    setBusy(false)
    if (!r.ok) {
      setFormError(r.reason)
      return
    }
    close()
    pushFlag({ channel: 'basari', title: 'Görünüm kaydedildi', description: r.data.label })
  }

  return (
    <>
      <Popover
        label="Kayıtlı görünümler"
        align="right"
        panelClassName="fpop"
        trigger={(p) => (
          <Button size="sm" {...p}>
            Kayıtlı görünümler ({items.length})
          </Button>
        )}
      >
        {({ close: closeMenu }) => (
          <ul className="sv-list" aria-label="Kayıtlı görünümler">
            {error && <li role="alert" className="subtle">{error}</li>}
            {items.length === 0 && !error && <li className="subtle">Henüz kayıtlı görünüm yok.</li>}
            {items.map((v) => (
              <li key={v.id} className="sv-row">
                <button
                  type="button"
                  className="sv-apply"
                  onClick={() => {
                    closeMenu()
                    navigate({ pathname: `/${list}`, search: v.query ? `?${v.query}` : '' })
                  }}
                >
                  {v.label}
                </button>
                <Button size="sm" variant="subtle" aria-label={`${v.label} görünümünü sil`} onClick={() => void remove(v.id)}>
                  Sil
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Popover>
      <Button size="sm" onClick={() => setSaving(true)}>
        Görünümü kaydet
      </Button>
      <Modal
        open={saving}
        onClose={close}
        title="Görünümü kaydet"
        size="sm"
        footer={
          <>
            <Button onClick={close}>İptal</Button>
            <Button variant="primary" onClick={() => void save()} disabled={!name.trim() || busy}>
              Kaydet
            </Button>
          </>
        }
      >
        <Input label="Görünüm adı" value={name} onChange={(e) => setName(e.target.value)} placeholder="Örn. Bu haftanın açık soruları" maxLength={60} />
        {formError && (
          <p role="alert" className="subtle">
            {formError}
          </p>
        )}
        <p className="subtle">Süzgeç, sıralama ve gruplama birlikte kaydedilir.</p>
      </Modal>
    </>
  )
}
