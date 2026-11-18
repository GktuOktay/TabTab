import { useState } from 'react'
import { useAllProjects } from '../../data'
import type { BaselineInputInfo, RunnerMetricsInfo, RunnerSettingsInfo } from '../../repo'
import { dyn, pc } from '../../ui/dyn'
import { Button, Card, Checkbox, Input, Lozenge, Skeleton, Textarea, Toggle, pushFlag } from '../../ui'
import { useRunnerActions, useRunnerMetrics, useRunnerSettings } from './runnerHooks'
import './work.css'

// Runner kartı (spec-0007, http modu): kill switch (CEO, denetlenir), proje başına açma, sınırlar, token metrikleri,
// elle temel ölçüm ve karşılaştırma grafiği. Runner YALNIZ ajan token'ının yapabildiğini yapar; burada CEO adına eylem yoktur.

const fmt = (n: number): string => n.toLocaleString('tr-TR')
const pct = (n: number | null): string => (n === null ? '—' : `${Math.round(n * 100)}%`)
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : 'İşlem yapılamadı.')
const MODE_LABEL = { resumed: 'Sürdürülen', fresh: 'Taze', triage: 'Triage' } as const

export function RunnerCard() {
  const s = useRunnerSettings()
  const m = useRunnerMetrics(7)
  if (s.status === 'pending') return <Skeleton />
  if (s.status === 'error') return <div className="dash-warn" role="alert">{errMsg(s.error)}</div>
  return (
    <Card className="u-margin-top-16" aria-label="Runner">
      <SettingsPart s={s.data} />
      {m.data ? <MetricsPart m={m.data} /> : <Skeleton />}
      {m.data && <BaselinePart m={m.data} />}
    </Card>
  )
}

function SettingsPart({ s }: { s: RunnerSettingsInfo }) {
  const { update } = useRunnerActions()
  const projects = useAllProjects().data
  const fail = (e: unknown) => pushFlag({ channel: 'hata', title: 'Runner ayarı kaydedilemedi', description: errMsg(e) })
  const [form, setForm] = useState<Record<string, string> | null>(null)
  const f = form ?? { debounce: String(s.debounceMinutes), ttl: String(s.cacheTtlMinutes), conc: String(s.maxConcurrent), cap: String(s.dailyTokenCap), qs: s.quietStart ?? '', qe: s.quietEnd ?? '', worker: s.workerModel, triage: s.triageModel }
  const set = (k: string, v: string) => setForm({ ...f, [k]: v })
  const [err, setErr] = useState('')
  const save = () => {
    const n = (k: string): number => Number(f[k])
    if (![n('debounce'), n('ttl'), n('conc'), n('cap')].every((x) => Number.isInteger(x) && x >= 0)) return setErr('Sayılar tam sayı olmalı.')
    if ((f.qs === '') !== (f.qe === '')) return setErr('Sessiz saat için başlangıç ve bitişi birlikte girin.')
    setErr('')
    update.mutate(
      { debounceMinutes: n('debounce'), cacheTtlMinutes: n('ttl'), maxConcurrent: n('conc'), dailyTokenCap: n('cap'), quietStart: f.qs || null, quietEnd: f.qe || null, workerModel: f.worker, triageModel: f.triage },
      { onSuccess: () => setForm(null), onError: (e) => setErr(errMsg(e)) },
    )
  }
  const toggleProject = (id: string, on: boolean) => update.mutate({ projects: on ? [...s.projects, id] : s.projects.filter((p) => p !== id) }, { onError: fail })
  return (
    <>
      <div className="wk-bar">
        <h2 className="dash-card-h u-font-size-14">Runner</h2>
        <Lozenge tone={s.enabled ? 'prog' : 'def'}>{s.enabled ? 'Açık' : 'Kapalı'}</Lozenge>
        <Toggle label="Runner açık" checked={s.enabled} onChange={(v) => update.mutate({ enabled: v }, { onError: fail })} disabled={update.isPending} />
      </div>
      <p className="wk-note">
        Runner, ajanları olaylar gelince uyandırır (debounce ile toplu) ve yalnız ajan token'ının izin verdiğini yapar; CEO adına imza, onay ya da cevap üretemez. Anahtar kapalıyken hiçbir ajan uyandırılmaz. Açma/kapatma denetime yazılır.
      </p>
      <fieldset className="wk-fs" disabled={update.isPending}>
        <legend className="wk-note">Runner'ın izleyeceği projeler</legend>
        {projects.length === 0 ? <span className="wk-note">Proje yok.</span> : projects.map((p) => <Checkbox key={p.id} label={`${p.key} · ${p.title}`} checked={s.projects.includes(p.id)} onChange={(e) => toggleProject(p.id, e.target.checked)} />)}
      </fieldset>
      <form className="wk-grid" onSubmit={(e) => { e.preventDefault(); save() }} noValidate>
        <Input label="Debounce (dk)" type="number" min={0} value={f.debounce} onChange={(e) => set('debounce', e.target.value)} />
        <Input label="Önbellek TTL (dk)" type="number" min={1} value={f.ttl} onChange={(e) => set('ttl', e.target.value)} />
        <Input label="Eşzamanlı oturum" type="number" min={1} max={4} value={f.conc} onChange={(e) => set('conc', e.target.value)} />
        <Input label="Günlük token sınırı" type="number" min={10000} value={f.cap} onChange={(e) => set('cap', e.target.value)} />
        <Input label="Sessiz saat başlangıcı" type="time" value={f.qs} onChange={(e) => set('qs', e.target.value)} />
        <Input label="Sessiz saat bitişi" type="time" value={f.qe} onChange={(e) => set('qe', e.target.value)} />
        <Input label="Çalışma modeli" value={f.worker} onChange={(e) => set('worker', e.target.value)} />
        <Input label="Triage modeli" value={f.triage} onChange={(e) => set('triage', e.target.value)} />
        <Toggle label="Triage açık (ucuz ön kontrol)" checked={s.triageEnabled} onChange={(v) => update.mutate({ triageEnabled: v }, { onError: fail })} />
        <div>
          <Button type="submit" loading={update.isPending}>Runner ayarlarını kaydet</Button>
          {err && <div className="wk-note" role="alert">{err}</div>}
        </div>
      </form>
    </>
  )
}

function Bar({ value, max, label, tone = 'brand' }: { value: number; max: number; label: string; tone?: 'brand' | 'warn' | 'muted' }) {
  const w = max > 0 ? Math.min(100, Math.max(value > 0 ? 2 : 0, (value / max) * 100)) : 0
  return (
    <div className="wk-bar-row" role="img" aria-label={label}>
      <div className={`wk-bar-fill dv-w ${tone}`} ref={dyn({ '--dv-w': pc(w) })} />
    </div>
  )
}

function MetricsPart({ m }: { m: RunnerMetricsInfo }) {
  const t = m.totals
  const maxDay = Math.max(m.today.cap, ...m.daily.map((d) => d.tokens), 1)
  return (
    <section aria-label="Runner metrikleri" className="u-margin-top-16">
      <h3 className="dash-card-h u-font-size-14">Token metrikleri (son {m.days} gün)</h3>
      <dl className="wk-dl">
        <dt>Bugün</dt>
        <dd>
          {fmt(m.today.tokens)} / {fmt(m.today.cap)} token {m.today.capReached && <Lozenge tone="err">Sınıra ulaşıldı</Lozenge>}
          <Bar value={m.today.tokens} max={m.today.cap} label={`Günlük kullanım ${fmt(m.today.tokens)} / ${fmt(m.today.cap)}`} tone={m.today.capReached ? 'warn' : 'brand'} />
        </dd>
        <dt>İş başına token</dt>
        <dd>{t.tokensPerItem === null ? '—' : fmt(t.tokensPerItem)} <span className="wk-note">({t.handledItems} iş, {t.runs} çalışma)</span></dd>
        <dt>Önbellek isabeti</dt>
        <dd>{pct(t.cacheHitRatio)} <span className="wk-note">okuma {fmt(t.cacheReadTokens)} · yazma {fmt(t.cacheWriteTokens)} · girdi {fmt(t.inputTokens)}</span></dd>
        <dt>Çalışma başına</dt>
        <dd>
          {m.byMode.map((x) => (
            <div key={x.mode}>
              {MODE_LABEL[x.mode]}: {x.avgTokens === null ? '—' : fmt(x.avgTokens)} token <span className="wk-note">({x.runs} çalışma)</span>
            </div>
          ))}
        </dd>
      </dl>
      <div className="wk-days" aria-label="Günlük token kullanımı">
        {m.daily.map((d) => (
          <div key={d.day} className="wk-day">
            <Bar value={d.tokens} max={maxDay} label={`${d.day}: ${fmt(d.tokens)} token`} />
            <span className="wk-note">{d.day.slice(5)}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

function BaselinePart({ m }: { m: RunnerMetricsInfo }) {
  const { addBaseline } = useRunnerActions()
  const today = new Date().toISOString().slice(0, 10)
  const empty = { day: today, label: '', items: '1', i: '', o: '', r: '', w: '', json: '' }
  const [f, setF] = useState(empty)
  const [err, setErr] = useState('')
  const set = (k: keyof typeof empty, v: string) => setF({ ...f, [k]: v })
  const save = () => {
    if (!f.label.trim()) return setErr('Etiket gerekli.')
    const items = Number(f.items)
    if (!Number.isInteger(items) || items < 0) return setErr('İş sayısı tam sayı olmalı.')
    const num = (v: string): number | undefined => (v === '' ? undefined : Number(v))
    const input: BaselineInputInfo = f.json.trim() ? { day: f.day, label: f.label.trim(), items, usageJson: f.json.trim() } : { day: f.day, label: f.label.trim(), items, ...(num(f.i) !== undefined ? { inputTokens: num(f.i)! } : {}), ...(num(f.o) !== undefined ? { outputTokens: num(f.o)! } : {}), ...(num(f.r) !== undefined ? { cacheReadTokens: num(f.r)! } : {}), ...(num(f.w) !== undefined ? { cacheWriteTokens: num(f.w)! } : {}) }
    setErr('')
    addBaseline.mutate(input, { onSuccess: () => setF(empty), onError: (e) => setErr(errMsg(e)) })
  }
  const c = m.comparison
  const max = Math.max(c.manualTokensPerItem ?? 0, c.runnerTokensPerItem ?? 0, 1)
  return (
    <section aria-label="Manuel temel ölçüm" className="u-margin-top-16">
      <h3 className="dash-card-h u-font-size-14">Manuel temel ölçüm</h3>
      <p className="wk-note">Bir hafta boyunca elle yürüttüğünüz oturumların token kullanımını girin (ya da <code>claude -p --output-format json</code> çıktısını yapıştırın); Runner ile iş başına token karşılaştırılır.</p>
      <form className="wk-grid" onSubmit={(e) => { e.preventDefault(); save() }} noValidate>
        <Input label="Gün" type="date" value={f.day} onChange={(e) => set('day', e.target.value)} />
        <Input label="Etiket" value={f.label} onChange={(e) => set('label', e.target.value)} />
        <Input label="İş sayısı" type="number" min={0} value={f.items} onChange={(e) => set('items', e.target.value)} />
        <Input label="Girdi token" type="number" min={0} value={f.i} onChange={(e) => set('i', e.target.value)} />
        <Input label="Çıktı token" type="number" min={0} value={f.o} onChange={(e) => set('o', e.target.value)} />
        <Input label="Önbellek okuma" type="number" min={0} value={f.r} onChange={(e) => set('r', e.target.value)} />
        <Input label="Önbellek yazma" type="number" min={0} value={f.w} onChange={(e) => set('w', e.target.value)} />
        <Textarea label="claude usage JSON (isteğe bağlı)" rows={3} value={f.json} onChange={(e) => set('json', e.target.value)} />
        <div>
          <Button type="submit" loading={addBaseline.isPending}>Ölçümü kaydet</Button>
          {err && <div className="wk-note" role="alert">{err}</div>}
        </div>
      </form>
      {m.baseline.entries.length > 0 && (
        <ul className="wk-notes" aria-label="Kayıtlı manuel ölçümler">
          {m.baseline.entries.map((e) => (
            <li key={e.id}>
              {e.day} · {e.label} · {e.items} iş · {fmt(e.inputTokens + e.outputTokens + e.cacheReadTokens + e.cacheWriteTokens)} token {e.source === 'import' && <span className="wk-note">(içe aktarım)</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="wk-cmp" aria-label="Karşılaştırma">
        <div>Manuel: {c.manualTokensPerItem === null ? 'veri yok' : `${fmt(c.manualTokensPerItem)} token/iş`}</div>
        <Bar value={c.manualTokensPerItem ?? 0} max={max} label={`Manuel iş başına token: ${c.manualTokensPerItem ?? 'veri yok'}`} tone="muted" />
        <div>Runner: {c.runnerTokensPerItem === null ? 'veri yok' : `${fmt(c.runnerTokensPerItem)} token/iş`}</div>
        <Bar value={c.runnerTokensPerItem ?? 0} max={max} label={`Runner iş başına token: ${c.runnerTokensPerItem ?? 'veri yok'}`} />
        <strong>{c.savingsRatio === null ? 'Karşılaştırma için her iki tarafta veri gerekir.' : c.savingsRatio >= 0 ? `Runner %${Math.round(c.savingsRatio * 100)} tasarruf sağlıyor.` : `Runner %${Math.round(-c.savingsRatio * 100)} daha pahalı.`}</strong>
      </div>
    </section>
  )
}
