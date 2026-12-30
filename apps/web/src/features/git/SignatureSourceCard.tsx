import { useCallback, useContext, useId, useState } from 'react'
import { QueryClientContext } from '@tanstack/react-query'
import type { SignatureSource } from '@tabtab/domain'
import { useCustomerView } from '../../data'
import { useSession } from '../../data/session'
import { repo } from '../../repo'
import { messageFor } from '../../repo/messages'
import { Button, Card, ConfirmDialog, Lozenge, Skeleton } from '../../ui'
import { pushFlag } from '../../ui/flags'
import { useArchivedGuard } from '../dashboard/archiveGuardState'
import { useResult } from './useResult'

interface Props {
  projectId: string
  /** undefined = bağlantı okunuyor, null = okunamadı (sunucu denetler). */
  connected: boolean | null | undefined
}

/** Proje > Git: "Spec imza kaynağı" kartı (spec-0046 §4.1). Yalnız CEO; müşteri görünümünde istek de gönderilmez. */
export function SignatureSourceCard(props: Props) {
  const customerView = useCustomerView()
  const { session } = useSession()
  return customerView || session?.kind !== 'ceo' ? null : <SourceCard {...props} />
}

function SourceCard({ projectId, connected }: Props) {
  const id = useId()
  const queries = useContext(QueryClientContext)
  const archived = useArchivedGuard(projectId).archived
  const load = useCallback(() => repo.specs.signatureSource(projectId), [projectId])
  const { result, refresh, retry, set } = useResult(load)
  const [asking, setAsking] = useState<SignatureSource | null>(null)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')

  const data = result?.ok ? result.data : undefined
  const loading = !result || (result.ok && connected === undefined)
  const git = data?.source === 'git'
  const noConnection = connected === false
  const pending = !git && data ? data.pendingApprovals : 0
  const describedBy = [noConnection && !git && `${id}-conn`, archived && `${id}-archived`, pending > 0 && `${id}-pending`].filter(Boolean).join(' ')

  const change = async (to: SignatureSource) => {
    setSaving(true)
    setFailure('')
    const r = await repo.specs.setSignatureSource(projectId, to)
    if (r.ok) {
      set(r.data)
      const opened = r.data.pendingApprovals
      pushFlag({ channel: 'basari', title: to === 'git' ? 'İmza kaynağı artık git.' : `İmza kaynağı artık TabTab. ${opened ? `${opened} imza kartı açıldı.` : 'İmza kartı açılmadı.'}` })
    } else {
      // Bilinen kod ya da ortak ileti yoksa kartın kendi metni.
      setFailure(r.reason === messageFor(400, null) ? 'Ayar değiştirilemedi. Yeniden deneyin.' : r.reason)
      refresh()
    }
    // Ayar; spec listesi ve ayrıntısı, sayaçlar, onaylar ve işler birlikte yenilenir.
    void queries?.invalidateQueries()
    setSaving(false)
    setAsking(null)
  }

  return (
    <Card role="region" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="dash-card-h u-font-size-14">Spec imza kaynağı</h2>
      {result && !result.ok ? (
        <div role="alert">
          <p className="u-margin-0">Ayar okunamadı.</p>
          <Button size="sm" onClick={retry}>Yeniden dene</Button>
        </div>
      ) : (
        <div className="u-display-grid_gap-8">
          <div role="status">
            {loading ? (
              <span className="sr-only">Spec imza kaynağı yükleniyor.</span>
            ) : (
              data && (
                <>
                  <Lozenge tone="def">{git ? 'Kaynak: Git' : 'Kaynak: TabTab'}</Lozenge>
                  <p className="u-margin-0">
                    {git ? "İmza git'te atılır. TabTab imza istemez ve imzasız spec'e bağlı işi durdurmaz. Reddedilen spec'e bağlı iş yine ilerletilemez." : "İmza TabTab'da atılır. İmzasız spec'e bağlı iş başlayamaz."}
                  </p>
                </>
              )
            )}
            {saving && <p className="subtle small u-margin-0">Ayar değiştiriliyor.</p>}
          </div>
          {loading ? (
            <div aria-hidden="true"><Skeleton lines={2} /></div>
          ) : (
            data && (
              <>
                {noConnection && <p id={`${id}-conn`} className="subtle small u-margin-0">{git ? 'Git bağlantısı yok; bu projede şu an hiçbir imza kilidi yok.' : 'Önce git bağlantısını kurun.'}</p>}
                {archived && <p id={`${id}-archived`} className="subtle small u-margin-0">Proje arşivde.</p>}
                {pending > 0 && <p id={`${id}-pending`} className="subtle small u-margin-0">{`Bekleyen ${pending} spec imzası var. Önce ${pending === 1 ? 'onu' : 'onları'} sonuçlandırın.`}</p>}
                {failure && <p className="qa-error u-margin-0" role="alert">{failure}</p>}
                <div>
                  <Button
                    size="sm"
                    disabled={saving || archived || (!git && (noConnection || pending > 0))}
                    aria-describedby={describedBy || undefined}
                    onClick={() => {
                      refresh() // penceredeki sayılar güncel okunur
                      setAsking(git ? 'tabtab' : 'git')
                    }}
                  >
                    {git ? 'TabTab imzasına dön' : 'Git imzasına geç'}
                  </Button>
                </div>
              </>
            )
          )}
        </div>
      )}
      <ConfirmDialog
        open={asking !== null}
        onClose={() => {
          if (!saving) setAsking(null)
        }}
        onConfirm={() => change(asking as SignatureSource)}
        title={asking === 'git' ? 'Git imzasına geçilsin mi?' : 'TabTab imzasına dönülsün mi?'}
        confirmLabel={asking === 'git' ? 'Git imzasına geç' : 'TabTab imzasına dön'}
        description={
          asking === 'git'
            ? 'Bu projede imza kilidi kapanır. TabTab git imzasını doğrulamaz. İmza için işi durduran tek şey deponuzdaki kancalardır.'
            : `${data?.awaitingSpecs ? `${data.awaitingSpecs} spec için imza kartı açılacak.` : 'Açılacak imza kartı yok.'} ${data?.affectedIssues ? `Süren ${data.affectedIssues} iş, spec'i imzalanana kadar ilerletilemez.` : 'Bu değişiklikten etkilenen süren iş yok.'}`
        }
      />
    </Card>
  )
}
