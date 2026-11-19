import type { DigestData } from './aggregate.js'

// Özetin markdown dökümü (rapor gövdesi). Başlıklar ve bağlantılar yalnız site içi yollardır; kayıt başlıkları düz metne indirilir
// (köşeli parantez, satır sonu ve `<`/`>` kaldırılır), böylece döküm kayıt metniyle bağlantı ya da HTML enjekte edemez.

const plain = (s: string): string => s.replace(/[\[\]<>\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
const day = (iso: string, tz: string): string => new Intl.DateTimeFormat('tr-TR', { timeZone: tz, day: 'numeric', month: 'long' }).format(new Date(iso))
const link = (label: string, to: string): string => `[${plain(label)}](${to})`

export const digestTitle = (d: DigestData): string => `Haftalık özet ${d.week}`

export function digestMarkdown(d: DigestData): string {
  const code = new Map(d.projects.map((p) => [p.id, p.code]))
  const pc = (id: string): string => code.get(id) ?? '?'
  const out: string[] = []
  const last = new Date(Date.parse(d.to) - 1).toISOString()
  out.push(`${day(d.from, d.timezone)} - ${day(last, d.timezone)} (${d.week}, ${d.timezone})${d.partial ? ' · hafta bitmeden üretildi' : ''}`, '')

  out.push(`## Tamamlanan işler (${d.completed.total})`)
  if (d.completed.groups.length === 0) out.push('Bu hafta biten iş yok.')
  for (const g of d.completed.groups) {
    out.push(`### ${pc(g.projectId)} (${g.count})`)
    for (const i of g.items) out.push(`- ${link(i.key, `/isler/${i.id}`)} ${plain(i.title)}`)
    if (g.count > g.items.length) out.push(`- ... ve ${g.count - g.items.length} iş daha`)
  }
  out.push('')

  out.push(`## Teslimler (${d.deliveries.length})`)
  if (d.deliveries.length === 0) out.push('Bu hafta teslim yok.')
  for (const x of d.deliveries) out.push(`- ${link(x.key, '/teslimler')} ${plain(x.title)}${x.version ? ` · ${plain(x.version)}` : ''} (${pc(x.projectId)})`)
  out.push('')

  out.push(`## Verilen kararlar (${d.decisions.length})`)
  if (d.decisions.length === 0) out.push('Bu hafta karar verilmedi.')
  for (const x of d.decisions) out.push(`- ${link(x.key, `/kararlar/${x.id}`)} ${plain(x.title)} (${pc(x.projectId)})`)
  out.push('')

  out.push(`## İmzalanan spec'ler (${d.signedSpecs.length})`)
  if (d.signedSpecs.length === 0) out.push("Bu hafta imzalanan spec yok.")
  for (const x of d.signedSpecs) out.push(`- ${link(x.key, `/specler/${x.id}`)} ${plain(x.title)} (${pc(x.projectId)})`)
  out.push('')

  const w = d.waiting
  out.push(`## Bekleyen sorular ve onaylar (${w.questions.count + w.approvals.count})`)
  out.push(`- Açık soru: ${w.questions.count}${w.questions.oldest ? ` · en eskisi ${link(w.questions.oldest.key, `/sorular/${w.questions.oldest.id}`)} (${day(w.questions.oldest.createdAt, d.timezone)})` : ''}`)
  out.push(`- Bekleyen onay: ${w.approvals.count} (${w.approvals.signatures} imza)${w.approvals.oldest ? ` · en eskisi ${link(w.approvals.oldest.key, '/onaylar')} (${day(w.approvals.oldest.createdAt, d.timezone)})` : ''}`)
  out.push('')

  out.push(`## Takılan ve engelli işler (${d.stuck.length})`)
  if (d.stuck.length === 0) out.push('Takılan iş yok.')
  for (const x of d.stuck) out.push(`- ${link(x.key, `/isler/${x.id}`)} ${plain(x.title)} · ${x.reason === 'blocked' ? 'engelli' : 'hareketsiz'} ${x.days} gün (${pc(x.projectId)})`)
  out.push('')

  out.push(`## Risk değişimleri (${d.risks.length})`)
  if (d.risks.length === 0) out.push('Risk değişimi yok.')
  for (const x of d.risks) out.push(`- ${link(x.key, '/riskler')} ${plain(x.title)} · ${x.change === 'new' ? 'yeni' : 'güncellendi'} · ${x.level === 'high' ? 'yüksek' : x.level === 'medium' ? 'orta' : 'düşük'} (${x.score}) (${pc(x.projectId)})`)
  out.push('')

  out.push('## Ajan özeti')
  if (d.agents.length === 0) out.push('Kayıtlı ajan yok.')
  for (const a of d.agents) out.push(`- ${plain(a.displayName)} (${a.agentId}): ${a.completed} iş bitirdi, ${a.questionsAsked} soru sordu${a.tokens ? `, ${a.tokens.inputTokens + a.tokens.outputTokens} token (${a.tokens.runs} çalışma)` : ''}`)
  out.push('')

  out.push(`## Gelecek hafta (${d.nextWeek.issues.length})`)
  if (d.nextWeek.overdue > 0) out.push(`- Vadesi geçmiş açık iş: ${d.nextWeek.overdue}`)
  if (d.nextWeek.issues.length === 0) out.push('Gelecek hafta vadesi gelen iş yok.')
  for (const x of d.nextWeek.issues) out.push(`- ${x.due} · ${link(x.key, `/isler/${x.id}`)} ${plain(x.title)} (${pc(x.projectId)})`)
  return out.join('\n')
}
