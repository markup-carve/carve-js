// carve#7341: a form carrier on a reference whose text folds to an empty key is ignored (C2-H-186).
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

function run(html: string): { source: string, codes: string[], messages: string[] } {
  const result = importDocument(html, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code),
    messages: result.diagnostics.map(entry => entry.message) }
}

describe('C2-H-186: an empty collapsed or shortcut reference imports as a full reference', () => {
  for (const form of ['collapsed', 'shortcut']) {
    it(`an empty <a> with the ${form} carrier`, () => {
      const result = run(`<p>a <a data-carve-ref="u" data-carve-ref-${form} href="/u"></a> b</p>`)
      expect(result.source).toBe('a [][u] b\n\n[u]: /u\n')
      expect(result.codes).toEqual(['import-carrier-ignored'])
      expect(result.messages[0]).toContain(`data-carve-ref-${form}`)
    })

    it(`an <a> of whitespace with the ${form} carrier`, () => {
      expect(run(`<ul><li><a data-carve-ref="u" data-carve-ref-${form} href="/u"> </a></li></ul>`).source)
        .toBe('- [ ][u]\n\n[u]: /u\n')
    })

    it(`an <img> with an empty alt and the ${form} carrier`, () => {
      const result = run(`<p>a <img data-carve-ref="u" data-carve-ref-${form} src="/u" alt=""> b</p>`)
      expect(result.source).toBe('a ![][u] b\n\n[u]: /u\n')
      expect(result.codes).toEqual(['import-carrier-ignored'])
    })
  }

  it('keeps the form of a reference whose text spells its label', () => {
    expect(run('<p><a data-carve-ref="u" data-carve-ref-collapsed href="/u">u</a></p>').source).toBe('[u][]\n\n[u]: /u\n')
    expect(run('<p><a data-carve-ref="u" data-carve-ref-shortcut href="/u">u</a></p>').source).toBe('[u]\n\n[u]: /u\n')
    expect(run('<p><img data-carve-ref="u" data-carve-ref-shortcut src="/u" alt="u"></p>').source).toBe('![u]\n\n[u]: /u\n')
  })
})
