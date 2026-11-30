import { describe, expect, it } from 'vitest'
import { parse, render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const html = (input: string): { source: string, codes: string[] } => {
  const result = importDocument(input, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

// Port of carve-js 0.1.17 test/djot-nul-heading-references.test.ts.
describe('carve-js#5837: U+0000 in HTML text is U+FFFD (C2-M-003, C2-A-044)', () => {
  it('replaces a NUL in text instead of dropping it', () => {
    const result = html('<p>a\0b</p>')
    expect(result.source).toBe('a\uFFFDb\n')
    expect(render(parse(result.source))).toBe('<p>a\uFFFDb</p>')
  })

  it('replaces a NUL in a heading, code and an attribute value alike', () => {
    expect(html('<h1>a\0b</h1><p title="x\0y">c<code>d\0e</code></p>').source)
      .toBe('= a\uFFFDb\n\n{title=x\uFFFDy}\nc`d\uFFFDe`\n')
  })

  it('keeps a Djot reference to a heading with a NUL landing on that heading', () => {
    const { source } = importDocument('# a\0b\n\n[a\0b][]\n', { from: 'djot' })
    expect(source).toBe('= a\uFFFDb\n\n[a\uFFFDb](#a\uFFFDb)\n')
    expect(render(parse(source))).toContain('<section id="a\uFFFDb">')
  })
})
