import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it } from 'vitest'
import type { PlDump } from '../../src/import/plane.js'
import { b3Env, type B3Env } from './env.js'
import { planeDump } from './fixtures/plane-dump.js'

let w: B3Env | undefined
afterEach(async () => {
  await w?.close()
  w = undefined
})

// emoji (iki UTF-16 birimi) kesim sınırına denk gelir: 200 (başlık), 50.000 (açıklama)
const TITLE = 'a'.repeat(199) + '😀 son'
const BODY = 'b'.repeat(49_999) + '😀 son'
const CASES = [
  ['başlık kesik', TITLE, 'gövde'],
  ['açıklama kesik', 'kısa', BODY],
  ['ikisi birden kesik', TITLE, BODY],
] as const

const dump = (title: string, body: string, changed = false): PlDump => {
  const d = planeDump()
  const issue = d.projects[0]!.issues!.find((i) => i.id === 'i55')!
  Object.assign(issue, { name: title, description_stripped: body })
  if (changed) Object.assign(issue, { priority: 'high', updated_at: '2026-10-09T09:00:00.000Z' })
  return d
}
const run = async (d: PlDump) => (await asSystem(() => w!.env.services.planeImporter.import(d, {}))).issues

describe('Plane yarım emoji', () => {
  it.each(CASES)('CB-5 %s: dokunulmamış iş güncellenir, çakışma sayılmaz', async (_name, title, body) => {
    w = await b3Env()
    await run(dump(title, body))
    const issues = await run(dump(title, body, true))
    expect(issues.updated).toBe(1)
    expect(issues.conflict).toBe(0)
  })

  it.each(CASES)('PB-1 %s: elle düzeltilmiş iş ezilmez, çakışma bildirilir', async (_name, title, body) => {
    w = await b3Env()
    await run(dump(title, body))
    w.env.db.prepare("UPDATE issue SET title = 'elle yazılan' WHERE key = 'SRI-55'").run()
    const issues = await run(dump(title, body, true))
    expect(issues.conflict).toBe(1)
    expect(w.env.db.prepare("SELECT title FROM issue WHERE key = 'SRI-55'").get()).toEqual({ title: 'elle yazılan' })
  })
})
