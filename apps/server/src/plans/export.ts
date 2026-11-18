import type { z } from 'zod'
import type { CustomerSummary } from '@tabtab/api-contract'

// WP-8 müşteri planı dışa aktarma: müşteri özetinden (`CustomerSummary`, yalnız müşteriye açık kayıtlar) tek dosyalık statik HTML.
// Betik yok, dış kaynak yok (ne <script>, ne bağ, ne görsel adresi), her metin kaçışlıdır; sayfa CSP ile de kilitlenir.
// PDF: sunucu tarafı üretim bağımlılık gerektirir (Türkçe yazı tipi gömme, satır kırma); onun yerine sayfa baskı için biçimlenmiştir
// (@page A4, bölünmeyen kartlar) ve tarayıcıdan "Yazdır -> PDF olarak kaydet" ile PDF alınır.

type Summary = z.infer<typeof CustomerSummary>

export const EXPORT_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]!)

const PHASE = { planned: 'Planlandı', active: 'Yapılıyor', done: 'Tamamlandı' } as const
const REQ = { new: 'Alındı', planned: 'Planlandı', in_progress: 'Yapılıyor', delivered: 'Teslim edildi' } as const
const DEL = { planned: 'Planlandı', in_review: 'Kontrol ediliyor', delivered: 'Teslim edildi' } as const
const LEVEL = { low: 'Düşük', medium: 'Orta', high: 'Yüksek' } as const
const TYPE = { phase: 'Aşama', requirement: 'İstek', issue: 'İş', document: 'Belge' } as const

const day = (iso: string): string => {
  const [y, m, d] = iso.slice(0, 10).split('-')
  return y && m && d ? `${d}.${m}.${y}` : iso
}

/** Çok küçük markdown alt kümesi (başlık, madde, kod bloğu, paragraf). Her şey kaçışlanır; bağlantı ve görsel üretilmez. */
export function renderBody(md: string): string {
  const out: string[] = []
  let list = false
  let fence = false
  let para: string[] = []
  const flushPara = (): void => {
    if (para.length) out.push(`<p>${para.join(' ')}</p>`)
    para = []
  }
  const closeList = (): void => {
    if (list) out.push('</ul>')
    list = false
  }
  const inline = (s: string): string => esc(s.replace(/\[\[([^\]]*)\]\]/g, '$1').replace(/!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1'))
  for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^```/.test(raw)) {
      flushPara()
      closeList()
      out.push(fence ? '</pre>' : '<pre>')
      fence = !fence
      continue
    }
    if (fence) {
      out.push(esc(raw) + '\n')
      continue
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(raw)
    const li = /^\s*[-*]\s+(.*)$/.exec(raw)
    if (h) {
      flushPara()
      closeList()
      out.push(`<h${h[1]!.length + 2}>${inline(h[2]!)}</h${h[1]!.length + 2}>`)
    } else if (li) {
      flushPara()
      if (!list) out.push('<ul>')
      list = true
      out.push(`<li>${inline(li[1]!)}</li>`)
    } else if (raw.trim() === '') {
      flushPara()
      closeList()
    } else {
      closeList()
      para.push(inline(raw.trim()))
    }
  }
  flushPara()
  closeList()
  if (fence) out.push('</pre>')
  return out.join('\n')
}

const CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1d2433;background:#fff;margin:0;padding:32px 20px}
main{max-width:820px;margin:0 auto}
h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:32px 0 10px;border-bottom:1px solid #d9dee8;padding-bottom:6px}h3{font-size:15px;margin:0 0 4px}h4,h5{margin:14px 0 4px}
.meta{color:#5b6475;margin:0 0 8px}
.card{border:1px solid #d9dee8;border-radius:8px;padding:12px 14px;margin:0 0 10px;break-inside:avoid;page-break-inside:avoid}
.row{display:flex;gap:10px;align-items:baseline;justify-content:space-between;flex-wrap:wrap}
.tag{display:inline-block;font-size:12px;border:1px solid #b8c0d0;border-radius:999px;padding:1px 9px;color:#3a4558;white-space:nowrap}
.tag.late{border-color:#c0392b;color:#c0392b}.tag.done{border-color:#1e7f4f;color:#1e7f4f}
.bar{height:8px;background:#e8ecf3;border-radius:4px;overflow:hidden;margin:8px 0 2px}.bar i{display:block;height:100%;background:#2b6cb0}
.muted{color:#5b6475;font-size:13px;margin:2px 0}
ul{margin:6px 0 0;padding-left:20px}pre{background:#f4f6fa;padding:10px;border-radius:6px;white-space:pre-wrap;font-size:13px}
footer{margin-top:36px;color:#5b6475;font-size:12px;border-top:1px solid #d9dee8;padding-top:10px}
@page{size:A4;margin:16mm}
@media print{body{padding:0;font-size:12px}h2{break-after:avoid}.card{border-color:#999}}
`

export function renderCustomerHtml(s: Summary): string {
  const p: string[] = []
  const sec = (title: string, body: string): void => {
    if (body) p.push(`<section><h2>${esc(title)}</h2>${body}</section>`)
  }

  if (s.goal && (s.goal.purpose || s.goal.objectives.length || s.goal.successCriteria.length)) {
    const list = (t: string, a: string[]): string => (a.length ? `<h4>${esc(t)}</h4><ul>${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '')
    sec('Amaç ve kapsam', `${s.goal.purpose ? `<p>${esc(s.goal.purpose)}</p>` : ''}${list('Hedefler', s.goal.objectives)}${list('Başarı ölçütleri', s.goal.successCriteria)}`)
  }

  sec(
    'Planlanan teslimler',
    s.items
      .map((i) => `<div class="card"><h3>${esc(i.title)}</h3>${i.detail ? `<p class="muted">${esc(i.detail)}</p>` : ''}${i.links.length ? `<p class="muted">İlgili: ${i.links.map((l) => `${esc(TYPE[l.type])} ${esc(l.title)}`).join(' · ')}</p>` : ''}</div>`)
      .join(''),
  )

  sec(
    'Takvim ve ilerleme',
    s.phases
      .map(
        (f) =>
          `<div class="card"><div class="row"><h3>${esc(f.title)}</h3><span><span class="tag${f.status === 'done' ? ' done' : ''}">${PHASE[f.status]}</span>${f.late ? ' <span class="tag late">Gecikti</span>' : ''}</span></div>` +
          `<p class="muted">${day(f.start)} – ${day(f.end)} · %${f.progress}</p><div class="bar" role="img" aria-label="İlerleme %${f.progress}"><i style="width:${f.progress}%"></i></div>${f.summary ? `<p>${esc(f.summary)}</p>` : ''}</div>`,
      )
      .join(''),
  )

  sec(
    'İstekler',
    s.requirements
      .map((r) => `<div class="card"><div class="row"><h3>${esc(r.title)}</h3><span class="tag${r.status === 'delivered' ? ' done' : ''}">${REQ[r.status]}</span></div>${r.acceptance.length ? `<ul>${r.acceptance.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}</div>`)
      .join(''),
  )

  sec(
    'Teslimler',
    s.deliveries
      .map((d) => `<div class="card"><div class="row"><h3>${esc(d.title)}${d.version ? ` · ${esc(d.version)}` : ''}</h3><span class="tag${d.status === 'delivered' ? ' done' : ''}">${DEL[d.status]}</span></div>${d.releaseNotes ? `<p>${esc(d.releaseNotes)}</p>` : ''}</div>`)
      .join(''),
  )

  sec(
    'Kararlar ve nedenleri',
    s.decisions
      .map((d) => `<div class="card"><h3>${esc(d.title)}</h3>${d.chosen ? `<p><strong>Karar:</strong> ${esc(d.chosen)}</p>` : ''}${d.why ? `<p><strong>Neden:</strong> ${esc(d.why)}</p>` : ''}</div>`)
      .join(''),
  )

  sec(
    'Riskler',
    s.risks
      .map((r) => `<div class="card"><div class="row"><h3>${esc(r.title)}</h3><span class="tag">${LEVEL[r.level]}</span></div>${r.mitigation ? `<p class="muted">Önlem: ${esc(r.mitigation)}</p>` : ''}</div>`)
      .join(''),
  )

  if (s.planBody?.trim()) sec('Notlar', renderBody(s.planBody))

  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(s.projectTitle)} · Müşteri planı</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header><h1>${esc(s.projectTitle)}</h1><p class="meta">Müşteri planı${s.customerName ? ` · ${esc(s.customerName)}` : ''} · ${day(s.generatedAt)}</p></header>
${p.join('\n') || '<p class="muted">Henüz paylaşılan kayıt yok.</p>'}
<footer>${esc(s.projectCode)} · ${day(s.generatedAt)} tarihinde derlendi.</footer>
</main>
</body>
</html>
`
}
