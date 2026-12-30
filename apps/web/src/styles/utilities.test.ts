import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/styles/utilities.css', 'utf8')

describe('yardımcı sınıflar', () => {
  it.each([
    ['u-display-flex_gap-8', 'display:flex !important;gap:8px !important'],
    ['u-display-flex_gap-8_align-items-center_flex-wrap-wrap', 'display:flex !important;gap:8px !important;align-items:center !important;flex-wrap:wrap !important'],
  ])('.%s tanımlıdır', (name, body) => {
    expect(css).toContain(`.${name}{${body}}`)
  })
})
