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
})
