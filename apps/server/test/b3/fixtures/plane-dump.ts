import type { PlDump } from '../../../src/import/plane.js'

// Gerçekçi sentetik Plane dump'ı (REST v1 biçiminde): SRI projesi, özel durumlar, etiket, cycle, modül, alt iş, ilişki, yorum, ek üst verisi.
export function planeDump(over: { title51?: string } = {}): PlDump {
  return {
    workspace: { slug: 'sr', name: 'SR' },
    members: [
      { id: 'u1', display_name: 'Göktuğ Oktay', email: 'ceo@example.com' },
      { id: 'u2', display_name: 'Ayşe Kaya', email: 'ayse@example.com' },
      { id: 'u3', display_name: 'Mehmet', email: 'mehmet@example.com' },
    ],
    projects: [
      {
        id: 'p1',
        identifier: 'SRI',
        name: 'Atlas Stok Analytics',
        description: '<p>Analitik panosu</p>',
        states: [
          { id: 's1', name: 'Backlog', group: 'backlog' },
          { id: 's2', name: 'Yapılacak', group: 'unstarted' },
          { id: 's3', name: 'Devam', group: 'started' },
          { id: 's4', name: 'In Review', group: 'started' },
          { id: 's5', name: 'Engelli', group: 'started' },
          { id: 's6', name: 'Bitti', group: 'completed' },
          { id: 's7', name: 'İptal', group: 'cancelled' },
        ],
        labels: [
          { id: 'l1', name: 'bug', color: '#ff0000' },
          { id: 'l2', name: 'rapor', color: '#00aa00' },
        ],
        cycles: [{ id: 'c1', name: 'Sprint 1', description: '<p>ilk</p>', start_date: '2026-10-01', end_date: '2026-10-14', issue_ids: ['i51', 'i52'] }],
        modules: [{ id: 'm1', name: 'Raporlama', description: '', start_date: '2026-10-01', target_date: '2026-12-01', status: 'in-progress', lead: 'u2', issue_ids: ['i51', 'i53'] }],
        issues: [
          { id: 'i51', sequence_id: 51, name: over.title51 ?? 'Panoya filtre ekle', description_html: '<h2>Amaç</h2><p>Tarih <strong>filtresi</strong> ve <a href="https://ok.example">bağlantı</a>.</p><script>alert(1)</script><ul><li>bir</li><li>iki</li></ul>', priority: 'urgent', state: 's1', assignees: ['u1', 'u2', 'u3'], labels: ['l1', 'l2'], start_date: '2026-10-02', target_date: '2026-10-10', estimate_point: '3', created_at: '2026-10-01T09:00:00.000Z', updated_at: '2026-10-05T09:00:00.000Z', created_by: 'u1', cycle: 'c1', modules: ['m1'], relations: { blocking: ['i52'] }, comments: [{ id: 'k1', comment_html: '<p>Başlıyorum</p>', created_at: '2026-10-02T10:00:00.000Z', actor: 'u2' }, { id: 'k2', comment_html: '<p>Tamam <em>devam</em></p>', created_at: '2026-10-03T10:00:00.000Z', actor: 'u1' }] },
          { id: 'i52', sequence_id: 52, name: 'Filtre testleri', description_html: '<p>test</p>', priority: 'high', state: 's4', assignees: ['u2'], labels: ['l1'], parent: 'i51', created_at: '2026-10-02T09:00:00.000Z', updated_at: '2026-10-06T09:00:00.000Z', created_by: 'u2', cycle: 'c1', relations: { blocked_by: ['i51'], relates_to: ['i54'] }, comments: [] },
          { id: 'i53', sequence_id: 53, name: 'Rapor dışa aktarma', description_stripped: 'CSV ve PDF', priority: 'medium', state: 's6', assignees: ['u1'], target_date: '2026-11-01', created_at: '2026-10-03T09:00:00.000Z', updated_at: '2026-10-20T09:00:00.000Z', created_by: 'u1', modules: ['m1'], comments: [{ id: 'k3', comment_stripped: 'Bitti', created_at: '2026-10-20T10:00:00.000Z', actor: 'u1' }], attachments: [{ id: 'a1', attributes: { name: 'ornek.pdf', size: 2048 } }] },
          { id: 'i54', sequence_id: 54, name: 'Eski fikir', description_html: '', priority: 'low', state: 's7', assignees: [], created_at: '2026-10-04T09:00:00.000Z', updated_at: '2026-10-04T09:00:00.000Z', created_by: 'u3', relations: { relates_to: ['i52'] } },
          { id: 'i55', sequence_id: 55, name: 'Yeni grafik', priority: 'none', state: 's2', assignees: ['u3'], created_at: '2026-10-05T09:00:00.000Z', updated_at: '2026-10-05T09:00:00.000Z', created_by: 'u3' },
          { id: 'i56', sequence_id: 56, name: 'Veri kaynağı bekliyor', priority: 'medium', state: 's5', created_at: '2026-10-06T09:00:00.000Z', updated_at: '2026-10-06T09:00:00.000Z', created_by: 'u1' },
          { id: 'i57', sequence_id: 57, name: 'Üzerinde çalışılan', priority: 'medium', state: 's3', assignees: ['u1'], created_at: '2026-10-07T09:00:00.000Z', updated_at: '2026-10-07T09:00:00.000Z', created_by: 'u1' },
          { id: 'i120', sequence_id: 120, name: 'Sayaç testi', priority: 'none', state: 's1', created_at: '2026-10-08T09:00:00.000Z', updated_at: '2026-10-08T09:00:00.000Z', created_by: 'u1' },
        ],
      },
    ],
  }
}
