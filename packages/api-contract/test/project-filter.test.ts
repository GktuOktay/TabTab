import { describe, expect, it } from 'vitest'
import { CsvList, ProjectFilter } from '../src/index.js'

// CB-12: ProjectFilter kendi sınırını taşır (6.000 karakter, 200 girdi); CsvList 500 karakterde kalır.
const ids = (n: number) => Array.from({ length: n }, (_, i) => `01J9Z3K8M6Q4W2T7V5X1B${String(i).padStart(5, '0')}`)

describe('ProjectFilter (CB-12)', () => {
  it('60 ve 200 kimlik kabul; 201 red', () => {
    expect(ProjectFilter.parse(ids(60).join(','))).toHaveLength(60)
    expect(ProjectFilter.parse(ids(200).join(','))).toHaveLength(200)
    expect(ProjectFilter.safeParse(ids(201).join(',')).success).toBe(false)
  })
  it('200 girdi kırpıldıktan sonra sayılır (boş girdi ve boşluk sayılmaz)', () => {
    expect(ProjectFilter.parse(` ${ids(200).join(' , ')},, `)).toHaveLength(200)
    expect(ProjectFilter.safeParse(ids(201).map((x) => ` ${x} `).join(',')).success).toBe(false)
  })
  it('metin 6.000 karakteri aşarsa red; tam 6.000 kabul', () => {
    expect(ProjectFilter.safeParse('a'.repeat(6000)).success).toBe(true)
    expect(ProjectFilter.safeParse('a'.repeat(6001)).success).toBe(false)
    expect(ProjectFilter.safeParse('').success).toBe(false)
  })
  it('CsvList değişmedi: 500 karakter sınırı', () => {
    expect(CsvList.safeParse('a'.repeat(500)).success).toBe(true)
    expect(CsvList.safeParse('a'.repeat(501)).success).toBe(false)
    expect(CsvList.safeParse(ids(60).join(',')).success).toBe(false)
  })
})
