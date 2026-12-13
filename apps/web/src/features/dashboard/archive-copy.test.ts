import { describe, expect, it } from 'vitest'
import { COPY, t, tf } from './copy'
import { LIST_TRUNCATED_TEXT, messageFor } from '../../repo/messages'

/** docs/kanit/0018-copy-deck.md (§1 ve §2) birebir; docs/kanit git'te değil, bu yüzden sabit burada (AC-10). */
const DECK: Record<string, string> = {
  'archive.action.archive': 'Arşivle',
  'archive.action.unarchive': 'Arşivden çıkar',
  'archive.confirm.title': 'Projeyi arşivle',
  'archive.confirm.body': '{code} arşivlenecek. Hiçbir kayıt silinmez. Proje listelerden, sayaçlardan, aramadan ve bildirimlerden çıkar ve salt okunur olur. İstediğiniz zaman arşivden çıkarabilirsiniz.',
  'archive.confirm.counts': 'Bu projede {questions} açık soru, {approvals} bekleyen onay/imza ve ajanlarca alınmış {claims} iş var.',
  'archive.confirm.countsNote': 'Bunlar arşivde bekler; arşivden çıkarana kadar cevaplanamaz ya da karara bağlanamaz. Alınmış işler serbest bırakılır.',
  'archive.confirm.none': 'Bu projede açık soru, bekleyen onay ya da alınmış iş yok.',
  'archive.confirm.submit': 'Arşivle',
  'archive.confirm.cancel': 'Vazgeç',
  'archive.preview.loading': 'Sayılar yükleniyor…',
  'archive.preview.error': 'Bekleyenlerin sayısı alınamadı. Yeniden deneyin; sayılar görünmeden arşivlenemez.',
  'archive.done': '{code} arşivlendi.',
  'archive.undone': '{code} arşivden çıkarıldı. Durumu: Aktif.',
  'archive.error.failed': 'Arşivleme yapılamadı. Yeniden deneyin.',
  'archive.banner': 'Bu proje arşivde ve salt okunur. Değişiklik yapmak için arşivden çıkarın.',
  'archive.filter.show': 'Arşivlenenleri göster',
  'archive.badge': 'Arşivli',
  'archive.empty': 'Arşivlenmiş proje yok.',
  'list.truncated': 'Liste çok büyük; tamamı yüklenemedi. Süzgeç kullanın.',
  'search.capped': 'Çok sayıda eşleşme var; en yeni {n} eşleşme arasından sıralandı. Aramayı daraltın.',
  'search.count.capped': '{n}+',
  'archive.link.label': 'Arşiv',
}
const PROJECT_ARCHIVED = 'Proje arşivde; değişiklik yapılamaz. Önce arşivden çıkarın.'

describe('kopya destesi (AC-10)', () => {
  it.each(Object.entries(DECK))('%s metni birebir', (key, text) => {
    expect((COPY as Record<string, string>)[key]).toBe(text)
  })

  it('destedeki her anahtar tanımlı; COPY\'de deste dışı archive.* / search.* anahtarı yok', () => {
    const extra = Object.keys(COPY).filter((k) => /^(archive\.|search\.|list\.truncated)/.test(k) && !(k in DECK))
    expect(extra).toEqual([])
  })

  it('project_archived hatası messages.ts metnini verir; list.truncated metni deste ile aynı', () => {
    expect(messageFor(409, { code: 'rule_violation', subcode: 'project_archived' })).toBe(PROJECT_ARCHIVED)
    expect(LIST_TRUNCATED_TEXT).toBe(DECK['list.truncated'])
  })

  it('yer tutucular doldurulur', () => {
    expect(tf('archive.done', { code: 'SR' })).toBe('SR arşivlendi.')
    expect(t('archive.badge')).toBe('Arşivli')
  })

  it('kaynakta her archive.* kullanımı tanımlı bir anahtara gider', () => {
    const files = import.meta.glob<string>(['../../**/*.ts', '../../**/*.tsx', '!../../**/*.test.*'], { query: '?raw', import: 'default', eager: true })
    const used = new Set<string>()
    for (const [path, src] of Object.entries(files)) {
      if (path.endsWith('/features/dashboard/copy.ts')) continue
      for (const m of src.matchAll(/\b(?:t|tf)\(\s*'(archive\.[\w.]+|search\.[\w.]+|list\.truncated)'/g)) used.add(m[1]!)
    }
    expect(used.size).toBeGreaterThan(8)
    for (const k of used) expect(k in DECK, k).toBe(true)
  })
})
