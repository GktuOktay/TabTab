import { describe, expect, it } from 'vitest'
import { findHidden, hashBody, validateSpecText } from '../src/index.js'

describe('K-32 / KA-33 gizli karakter ve ham HTML', () => {
  const bad: Array<[string, string]> = [
    ['U+200B', 'a​b'], ['U+200F', 'a‏b'], ['U+202E', 'a‮b'], ['U+2066', 'a⁦b'], ['U+2069', 'a⁩b'],
    ['U+2060', 'a⁠b'], ['U+2064', 'a⁤b'], ['U+FEFF', '﻿a'], ['U+0000', 'a\u0000b'], ['U+0007', 'a\u0007b'], ['U+00AD', 'a­b'],
  ]
  for (const [kind, text] of bad) it(`${kind} reddedilir (422 hidden_characters)`, () => {
    const r = validateSpecText(text)
    expect(r).toMatchObject({ ok: false, status: 422, code: 'hidden_characters' })
    expect(r.ok === false && r.fields?.[0].code).toBe(kind)
  })
  it('konum satır/sütun olarak bildirilir', () => {
    const r = validateSpecText('ilk\nikinci ​ satır')
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('satır 2, sütun 8') })
  })
  it('ham HTML etiketi ve yorumu reddedilir, kod bloklarında da; &lt; kaçışı serbest', () => {
    for (const t of ['<script>x</script>', 'a <b>kalın</b>', '<!-- gizli -->', '```\n<div>\n```', '</x>', '<?php']) expect(validateSpecText(t), t).toMatchObject({ ok: false, code: 'hidden_characters' })
    expect(validateSpecText('a &lt;b&gt; ve 1 < 2, 3 > 2, a<-b').ok).toBe(true)
  })
  it('\\n ve \\t serbest; \\r\\n ve NFC normalleşir; bodyHash depolanan baytlardan', () => {
    const r = validateSpecText('a\tb\r\nc\ré')
    expect(r).toEqual({ ok: true, text: 'a\tb\nc\né' })
    expect(hashBody(r.ok ? r.text : '')).toBe(hashBody('a\tb\nc\né'))
  })
  it('Türkçe, emoji ve markdown geçer', () => {
    expect(validateSpecText('## Amaç\n\nÇğıöşü İ ✓ 😀\n\n- madde\n> alıntı').ok).toBe(true)
  })
  it('başlık alan adı mesajda', () => {
    expect(validateSpecText('x​', 'title')).toMatchObject({ reason: expect.stringContaining('Başlıkta') })
    expect(findHidden('<b>​')).toHaveLength(2)
  })
})
