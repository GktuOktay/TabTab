import { useCallback, useId } from 'react'
import { Link } from 'react-router-dom'
import { useCustomerView } from '../../data'
import { useSession } from '../../data/session'
import { useScopedTo } from '../../mocks/scope'
import { repo, type SpecGitSignatureView, type SpecView } from '../../repo'
import { Button, Card, Lozenge } from '../../ui'
import { useResult } from '../git/useResult'

/** Durum sözcüğü, cümle ve ton. Hiçbir git durumu olumlu tonda gösterilmez (spec-0046 §4.2). */
interface Shown {
  word: string
  sentence: string
  warn?: boolean
}

const BY_STATUS: Record<Exclude<SpecGitSignatureView['status'], 'matched'>, Shown> = {
  not_connected: { word: 'Bağlantı yok', sentence: 'Bu projede git bağlantısı yok.' },
  not_found: { word: 'Dosya bulunamadı', sentence: "Depoda bu spec'e karşılık gelen dosya bulunamadı." },
  ambiguous: { word: 'Birden çok dosya', sentence: "Depoda bu spec'e uyan birden çok dosya var." },
  read_failed: { word: 'Depo okunamadı', sentence: 'Depo okunamadı.', warn: true },
}
const BY_SIGNATURE: Record<NonNullable<SpecGitSignatureView['signature']>, Shown> = {
  none: { word: 'İmza yok', sentence: 'Git imzası yok.' },
  content_matches: { word: 'Doğrulanmadı', sentence: 'İmza dosyası var, özeti depodaki dosyayla aynı (doğrulanmadı).' },
  content_changed: { word: 'Dosya değişmiş', sentence: 'İmza dosyası var, depodaki dosya sonradan değişmiş (doğrulanmadı).', warn: true },
  path_mismatch: { word: 'Yol uyuşmuyor', sentence: 'İmza dosyası başka bir yolu gösteriyor.', warn: true },
  unreadable: { word: 'İmza okunamadı', sentence: 'İmza dosyası okunamadı.', warn: true },
}

/** Spec ekranı: salt okunur "Git imzası" kartı. Yalnız CEO; müşteri görünümünde istek de gönderilmez. */
export function SpecGitCard({ spec }: { spec: SpecView }) {
  const customerView = useCustomerView()
  const { session } = useSession()
  return customerView || session?.kind !== 'ceo' ? null : <GitCard spec={spec} />
}

function GitCard({ spec }: { spec: SpecView }) {
  const id = useId()
  const scoped = useScopedTo()
  // Sürüm ya da imza kaynağı değişince yeniden okunur.
  const load = useCallback(() => repo.specs.gitSignature(spec.id), [spec.id, spec.versionN, spec.signatureSource]) // eslint-disable-line react-hooks/exhaustive-deps
  const { result, retry } = useResult(load)
  const data = result?.ok ? result.data : undefined
  const failed = result && (!result.ok || result.data.status === 'read_failed')
  const titleOnly = data?.status === 'matched' && data.match === 'title'
  const state = !data ? undefined : data.status === 'matched' ? (data.signature ? BY_SIGNATURE[data.signature] : undefined) : BY_STATUS[data.status]
  const word = titleOnly ? 'Metin farklı' : state?.word

  return (
    <Card role="region" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Git imzası</h3>
      {failed ? (
        <div role="alert">
          <Lozenge tone="warn">Depo okunamadı</Lozenge>
          <p className="u-margin-0">Depo okunamadı.</p>
          <Button size="sm" onClick={retry}>Yeniden dene</Button>
        </div>
      ) : (
        <div role="status">
          {!result ? (
            <>
              <Lozenge tone="def">Okunuyor</Lozenge>
              <p className="u-margin-0">Git durumu okunuyor.</p>
            </>
          ) : (
            state && (
              <>
                <Lozenge tone={titleOnly || state.warn ? 'warn' : 'def'}>{word}</Lozenge>
                {titleOnly && <p className="u-margin-0">Depodaki metin TabTab'daki sürümden farklı.</p>}
                <p className="u-margin-0">{state.sentence}</p>
              </>
            )
          )}
        </div>
      )}
      {data?.status === 'not_found' && <Link to={scoped(`/projeler/${spec.projectId}?t=git`)}>Git sekmesini aç</Link>}
      {data?.status === 'matched' && (
        <dl className="sp-git">
          {([['Dosya yolu', data.path], ['Dal', data.branch], ['Commit', data.commit]] as const).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd><code>{value}</code></dd>
            </div>
          ))}
        </dl>
      )}
      <p className="sp-note">Salt okunur. TabTab git imzasını doğrulamaz; bu kart hiçbir kilidi açmaz.</p>
    </Card>
  )
}
