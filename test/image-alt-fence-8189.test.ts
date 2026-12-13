import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/formats.ts'
import { render } from '../public/index.ts'

describe('image alt continued fence lines (carve#8189)', () => {
  for (const marker of [':::', '%%%']) {
    it(`escapes ${marker} on a continued alt line`, () => {
      const html = `<p><img src="u" alt="a\n${marker} c"></p>`
      const result = importDocument(html, { from: 'html' })
      expect(result.source).toBe(`![a\n\\${marker} c](u)\n`)
      expect(result.diagnostics.some(entry => entry.code === 'structure-unspellable')).toBe(false)
      expect(render(result.source)).toBe(render(result.tree))
    })
  }
  it('keeps a two percent near miss bare', () => {
    expect(importDocument('<p><img src="u" alt="a\n%% c"></p>', { from: 'html' }).source).toBe('![a\n%% c](u)\n')
  })
  it('keeps a bare final colon run bare when the image tail prevents a div', () => {
    const html = '<p>p</p><img src="/o" alt="a\n:::" data-carve-ref="r">'
    expect(importDocument(html, { from: 'html' }).source).toBe('p\n\n![a\n:::][r]\n\n[r]: /o\n')
  })

  it('round trips 1,000 fence alt variants', () => {
    for (let index = 0; index < 1000; index++) {
      const marker = index % 2 === 0 ? ':'.repeat(3 + index % 5) : '%'.repeat(3 + index % 5)
      const before = index % 3 === 0 ? 'a b' : index % 3 === 1 ? 'x' : 'a / b'
      const after = ` c${index}`
      const html = `<p><img src="u" alt="${before}\n${marker}${after}"></p>`
      const result = importDocument(html, { from: 'html' })
      expect(result.source).toContain(`\n\\${marker}${after}]`)
      expect(result.diagnostics.some(entry => entry.code === 'structure-unspellable')).toBe(false)
      expect(render(result.source)).toBe(render(result.tree))
    }
  })
})
