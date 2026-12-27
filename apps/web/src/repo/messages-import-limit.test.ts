import { describe, expect, it } from 'vitest'
import { messageFor } from './messages'

describe('içe aktarma sınırı metni (spec 0038)', () => {
  it('CB-3: bundle_too_large sabit metni verir', () => {
    expect(messageFor(422, { code: 'validation_failed', errors: [{ message: 'bundle_too_large' }] })).toBe(
      'Paket içe aktarma sınırını aşıyor (en çok 30.000 kayıt ve 100 MB kayıt verisi). Projeleri ayrı ayrı dışa aktarın; masanın tamamını yedek alıp geri yükleyerek taşıyın.',
    )
  })
})
