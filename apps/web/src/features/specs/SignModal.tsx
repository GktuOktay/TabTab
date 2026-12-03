import { useMemo, useState } from 'react'
import { CheckCircle2, FileX, PenLine, ShieldCheck, TriangleAlert } from 'lucide-react'
import { useActions, useAgentAccounts } from '../../data'
import type { SpecView } from '../../repo'
import { pushFlag } from '../../ui/flags'
import { Button, Lozenge, Modal } from '../../ui'
import { GATE_STATUS, diffLines, useSpecsLocal } from './mocks'
import { gateWriters, gateReportHash, needsOsNotice, previousSigned } from './signHelpers'
import './specs.css'

/**
 * İmza modalı (§12.1, B-3b): sunucunun hash'lediği baytların düz metni (biçimli görünüm yanında zorunlu sekme), önceki imzalı
 * sürümle satır farkı (imza düğmesinden önce), kapı yazarları ve KR-1 rozeti. İmza oturumlu süper admin tarafından atılır (ADR-0008: passkey şart değil); yalnız CEO.
 */
export function SignModal(props: { spec: SpecView; open: boolean; onClose: () => void; onSigned?: (startedTasks: number) => void }) {
  return props.open ? <SignModalBody {...props} /> : null
}

function SignModalBody({ spec, onClose, onSigned }: { spec: SpecView; onClose: () => void; onSigned?: (startedTasks: number) => void }) {
  const { signSpec } = useActions()
  const accounts = useAgentAccounts().data
  const [phase, setPhase] = useState<'idle' | 'loading' | 'done'>('idle')
  const [started, setStarted] = useState(0)
  const [error, setError] = useState('')
  const openFindings = spec.findings.filter((f) => f.open).length
  const gatesOk = spec.gates.every((g) => g.status === 'passed' || g.status === 'na')
  const ready = spec.status === 'awaiting_signature' && gatesOk && openFindings === 0
  const prev = previousSigned(spec)
  const diff = useMemo(() => (prev ? diffLines(prev.body, spec.body) : []), [prev, spec.body])
  const changes = diff.filter((d) => d.kind !== 'same').length
  const writers = useMemo(() => gateWriters(spec, accounts), [spec, accounts])
  const osNotice = needsOsNotice(spec)

  const sign = async () => {
    setPhase('loading')
    setError('')
    const r = await signSpec(spec.id, { versionN: spec.versionN, body: spec.body })
    if (!r.ok) {
      setError(r.reason)
      setPhase('idle')
      return
    }
    const n = r.data.unblocked.length
    useSpecsLocal.getState().setStarted(spec.id, r.data.unblocked)
    if (n) pushFlag({ channel: 'basari', title: `${n} iş Yapılacak'a geçti`, description: `${spec.key} imzası bağlı işleri açtı.` })
    setStarted(n)
    setPhase('done')
    onSigned?.(n)
  }

  return (
    <Modal
      open
      onClose={phase === 'loading' ? () => undefined : onClose}
      title={phase === 'done' ? 'İmzalandı' : `${spec.key} v${spec.version} imzala`}
      icon={phase === 'done' ? CheckCircle2 : PenLine}
      iconColor={phase === 'done' ? 'var(--success)' : 'var(--brand)'}
      size="md"
      footer={
        phase === 'done' ? (
          <Button variant="primary" onClick={onClose}>Kapat</Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={phase === 'loading'}>Vazgeç</Button>
            <Button variant="warn" loading={phase === 'loading'} disabled={!ready} onClick={() => void sign()}>
              {error ? 'Yeniden dene' : 'İmzala'}
            </Button>
          </>
        )
      }
    >
      {phase === 'done' ? (
        <div role="status">
          <p className="u-margin-0">İmza v{spec.version} sürümüne bağlandı ve spec kilitlendi.</p>
          <p className="sp-note">{started > 0 ? `${started} bağlı görev Yapılacak durumuna geçti.` : 'Bağlı görev yok.'}</p>
        </div>
      ) : (
        <div className="u-display-grid_gap-12">
          <div className="sp-kv"><span>Sürüm</span><b>v{spec.version}</b></div>
          {spec.bodyHash && <div className="sp-kv"><span>Metin özeti (SHA-256)</span><code title={spec.bodyHash}>{spec.bodyHash.slice(0, 12)}</code></div>}
          <div>
            {spec.gates.map((g) => {
              const w = writers.find((x) => x.gate === g.name)
              const rh = gateReportHash(g)
              return (
                <div className="sp-kv" key={g.name}>
                  <span>{g.name}</span>
                  <span className="u-display-flex_gap-8_align-items-center_flex-wrap-wrap">
                    {w && <small className="subtle" title={`token ${w.tokenId}`}>{w.agent ?? 'ajan'} · {w.prefix}</small>}
                    {rh.missing
                      ? <small className="subtle"><FileX className="i" size={14} strokeWidth={1.75} aria-hidden="true" /> rapor özeti yok</small>
                      : <small className="subtle" title={g.reportSha256 ?? undefined}>rapor özeti <code>{rh.prefix}</code>…</small>}
                    {w?.shared && <Lozenge tone="warn">Aynı token (KR-1)</Lozenge>}
                    <Lozenge tone={GATE_STATUS[g.status].tone}>{GATE_STATUS[g.status].label}</Lozenge>
                  </span>
                </div>
              )
            })}
          </div>
          {osNotice && (
            <div className="sp-banner warn" role="note">
              <TriangleAlert className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>Kapı ajanları aynı işletim sistemi kullanıcısında çalışır: kapı bağımsızlığı işletim sistemi düzeyinde garanti değildir (KR-1). Kapı raporlarını okuyun; imza insan kararıdır.</span>
            </div>
          )}
          <section aria-label="Önceki imzalı sürümle fark">
            <h3 className="sp-h3">Önceki imzalı sürümle fark</h3>
            {prev ? (
              <>
                <p className="sp-note u-margin-top-0" role="status">v{prev.version} imzası düştü; {changes === 0 ? 'metin aynı.' : `${changes} satır farklı.`}</p>
                <div className="sp-diff" role="region" aria-label="Önceki imzalı sürümle satır farkı" tabIndex={0}>
                  {diff.map((d, i) => (
                    <div key={i} className={d.kind}>{d.text}</div>
                  ))}
                </div>
              </>
            ) : (
              <p className="sp-note u-margin-top-0">Önceki imzalı sürüm yok: bu ilk imza.</p>
            )}
          </section>
          <section aria-label="İmzalanacak metin">
            <h3 className="sp-h3">İmzalanacak metin</h3>
            <pre className="sp-plain" tabIndex={0} aria-label="Düz metin (imzalanan baytlar)">{spec.body}</pre>
          </section>
          {(!ready || error) && (
            <div className="sp-banner warn" role="alert">
              <TriangleAlert className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{error || `${spec.status !== 'awaiting_signature' ? '"İmza bekliyor" aşamasında değil. ' : ''}${!gatesOk ? 'Tüm kapılar geçmedi. ' : ''}${openFindings > 0 ? `${openFindings} açık bulgu var. ` : ''}`}{!error && 'İmza için bunların tamamlanması gerekir.'}</span>
            </div>
          )}
          <div className="sp-banner info">
            <ShieldCheck className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Yukarıdaki metni (v{spec.version}, SHA-256 özeti ile) okudunuz ve imzalıyorsunuz. İmza yalnız sizin oturumunuzla atılır; ajan API ile imza atamaz. Metin 1 karakter değişirse imza geçersiz olur.</span>
          </div>
        </div>
      )}
    </Modal>
  )
}
