// carve#8736: a raw span among blocks is inline content (C2-H-186), not a raw block that shows its tags as text.
import { describe, expect, it } from 'vitest'
import { render } from '../../public/index.ts'
import { importDocument } from '../src/index.ts'

const gfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('a raw span that is the whole content of a block', () => {
  it.each([
    ['- <button></button>\n', '- `<button>`{=html}`</button>`{=html}\n'],
    ['- <template></template>\n- x\n', '- `<template>`{=html}`</template>`{=html}\n- x\n'],
    ['- a\n  - <select></select>\n', '- a\n  - `<select>`{=html}`</select>`{=html}\n'],
  ])('GFM %j', (input, source) => expect(gfm(input)).toBe(source))

  it.each(['- `<b>`{=html}\n', '- `<b>`{=html}\n- y\n', ':: a\n: `<b>`{=html}\n'])('reads back from a roundtrip render: %j', (source) => {
    const html = render(source, { roundtrip: true })
    expect(importDocument(html, { from: 'html', rawHtml: true }).source).toBe(source)
  })

  it('stands between paragraphs', () => {
    expect(importDocument('<p>a</p><span data-carve-raw="latex">\\x</span><p>b</p>', { from: 'html', rawHtml: true }).source)
      .toBe('a\n\n`\\x`{=latex}\n\nb\n')
  })

  it('leaves a raw element a raw block', () => {
    expect(importDocument('<ul><li><script>x</script></li></ul>', { from: 'html', rawHtml: true }).source)
      .toBe('- ```=html\n  <script>x</script>\n  ```\n')
  })
})
