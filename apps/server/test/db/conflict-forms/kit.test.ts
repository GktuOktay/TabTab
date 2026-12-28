import { describe, expect, it } from 'vitest'
import { checkInsert, sourceSql, sourceTexts } from './kit.js'

const NOW = '2026-11-18T10:00:00.000Z'

describe('conflict-forms yardımcısı', () => {
  it('kaynaktaki gerçek sayaç SQL\'i: tekrar satır eklemez, NULL hata verir', () => {
    const [sql] = sourceSql('core/rowops.ts', 'project_counter')
    expect(checkInsert(sql!, ['p', 'issue', 1]).constant).toEqual([])
  })

  it('SQL\'de sabit yazılı olanları adıyla listeler', () => {
    const { constant } = checkInsert("INSERT INTO ceo_user (id, display_name, created_at) VALUES ('ceo', 'CEO', ?) ON CONFLICT (id) DO NOTHING", [NOW])
    expect(constant).toEqual(['ceo_user.id NOT NULL', 'ceo_user.display_name NOT NULL', 'ceo_user.failed_logins NOT NULL', expect.stringMatching(/^ceo_user CHECK .*ceo/)])
  })

  it('NOT NULL yutan ekilmiş INSERT OR IGNORE yakalanır', () => {
    expect(() => checkInsert('INSERT OR IGNORE INTO system_flag (key, value, updated_at) VALUES (?, ?, ?)', ['k', 'v', NOW])).toThrow(/system_flag\.\w+: NULL hata vermedi/)
  })

  it('satır artıran tekrar yakalanır', () => {
    expect(() => checkInsert('INSERT INTO system_flag (key, value, updated_at) VALUES (hex(randomblob(8)) || ?, ?, ?)', ['k', 'v', NOW])).toThrow()
  })

  it('denenmeyen CHECK yakalanır; denenince geçer', () => {
    const sql = 'INSERT INTO issue_relation (id, from_id, to_id, type) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING'
    const ok = ['r', 'a', 'b', 'blocks']
    expect(() => checkInsert(sql, ok)).toThrow(/CHECK parametreyle/)
    expect(checkInsert(sql, ok, [['r', 'a', 'b', 'x'], ['r', 'a', 'a', 'blocks']]).constant).toEqual([])
  })

  it('yorumlar taranmaz; şablon yer tutucuyla okunur', () => {
    expect(sourceTexts("// 'yorum'\nconst a = `x ${1} y`; const b = info.lastInsertRowid")).toEqual(['x § y', 'lastInsertRowid'])
  })
})
