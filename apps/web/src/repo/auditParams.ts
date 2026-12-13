import type { AuditEvent } from '@tabtab/domain'
import type { ListParams } from './types'

const csv = (v: string | undefined): string[] => (v ? v.split(',') : [])

/** Sunucunun `GET /audit` süzgecinin mock karşılığı: aktör/eylem listesi, sonuç, arama, tarih aralığı, zaman sırası. Mock deposu eskiden yeniye tutulur. */
export function applyAuditParams(events: readonly AuditEvent[], p: ListParams): AuditEvent[] {
  const actors = csv(p.actor)
  const actions = csv(p.action)
  const q = p.q?.toLocaleLowerCase('tr')
  const from = p.from ? Date.parse(p.from) : null
  const to = p.to ? Date.parse(p.to) : null
  const wanted = p.result === 'ok' ? 'başarılı' : p.result === 'denied' ? 'reddedildi' : null
  const kept = events.filter((e) => {
    if (actors.length && !actors.includes(e.actor)) return false
    if (actions.length && !actions.includes(e.action)) return false
    if (wanted && e.result !== wanted) return false
    const t = Date.parse(e.at)
    if (from !== null && t < from) return false
    if (to !== null && t > to) return false
    if (q && !`${e.actor} ${e.action} ${e.recordType} ${e.recordId} ${e.summary}`.toLocaleLowerCase('tr').includes(q)) return false
    return true
  })
  const asc = p.sort === 'at:asc'
  const ordered = asc ? [...kept] : [...kept].reverse()
  return ordered.sort((a, b) => (asc ? 1 : -1) * (Date.parse(a.at) - Date.parse(b.at)))
}
