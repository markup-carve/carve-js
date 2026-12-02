import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const read = (html: string) => importDocument(html, { from: 'html' })

describe('carve#7363: denied image alt text follows inline whitespace rules', () => {
  it('drops a sole edge break and keeps the empty list item comment', () => {
    const result = read('<ul><li><img src="javascript:x" alt="\n"></li></ul>')
    expect(result.source).toBe('- %%\n')
    expect(result.diagnostics.map(entry => entry.code))
      .toEqual(['import-destination-denied', 'import-whitespace-normalized'])
    expect(result.document.children[0]).toMatchObject({ children: [{ children: [{ type: 'comment', value: '' }] }] })
  })

  it('splits an interior break into a soft break without a writer refusal', () => {
    const result = read('<ul><li><img src="javascript:x" alt="a\nb"></li></ul>')
    expect(result.source).toBe('- a\n  b\n')
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-destination-denied'])
    expect(result.document.children[0]).toMatchObject({ children: [{ children: [{ children: [
      { type: 'text', value: 'a' }, { type: 'soft_break' }, { type: 'text', value: 'b' },
    ] }] }] })
  })

  it('normalizes edge and interior breaks inside a fallback span that keeps image attributes', () => {
    const edge = read('<ul><li><img src="javascript:x" alt="\na" title="tip"></li></ul>')
    expect(edge.source).toBe('- [a]{title=tip}\n')
    expect(edge.diagnostics.map(entry => entry.code))
      .toEqual(['import-destination-denied', 'import-whitespace-normalized'])
    const interior = read('<p><img src="javascript:x" alt="a \n b" class="c"></p>')
    expect(interior.source).toBe('[a\nb]{.c}\n')
    expect(interior.diagnostics.map(entry => entry.code))
      .toEqual(['import-destination-denied', 'import-whitespace-normalized'])
  })

  it('keeps the fallback line in a caption, footnote, and figure body', () => {
    expect(read('<table><caption><img src="javascript:x" alt="a\nb"></caption><tr><td>c</td></tr></table>').source)
      .toBe('| c |\n^ a\n  b\n')
    expect(read('<figure><img src="javascript:x" alt="a\nb"><figcaption>cap</figcaption></figure>').source)
      .toBe('::: figure\na\nb\n:::\n^ cap\n')
    const note = '<section role="doc-endnotes"><ol><li id="fn1"><p><img src="javascript:x" alt="a\nb"></p></li></ol></section>' +
      '<p><a role="doc-noteref" href="#fn1">1</a></p>'
    expect(read(note).source).toContain('[^1]: a\n  b\n')
  })

  it('also trims an image-only BBCode fallback at the paragraph edge', () => {
    const empty = importDocument('[list][*][img=\n]javascript:x[/img][/list]', { from: 'bbcode' })
    expect(empty.source).toBe('- %%\n')
    expect(empty.diagnostics.map(entry => entry.code)).toEqual(['import-destination-denied'])
    const interior = importDocument('[img=a\nb]javascript:x[/img]', { from: 'bbcode' })
    expect(interior.source).toBe('a\nb\n')
    expect(interior.diagnostics.map(entry => entry.code)).toEqual(['import-destination-denied'])
    const repeated = importDocument('[list][*][img=a\n\nb]javascript:x[/img][/list]', { from: 'bbcode' })
    expect(repeated.source).toBe('- a\n  b\n')
    expect(repeated.diagnostics.map(entry => entry.code)).toEqual(['import-destination-denied'])
  })

  it('uses the same fallback text across 1000 alt, container, and sibling variants', () => {
    const wraps: [string, string][] = [
      ['<p>', '</p>'], ['<ul><li>', '</li></ul>'], ['<ol><li>', '</li></ol>'],
      ['<blockquote><p>', '</p></blockquote>'], ['<ul><li><p>', '</p></li></ul>'],
    ]
    const alts = ['\n', 'a\nb', '\na', 'a\n', 'a\n\nb', ' a\nb ', 'a\r\nb', 'a\tb\nc']
    for (let index = 0; index < 1000; index++) {
      const [open, close] = wraps[index % wraps.length]!
      const alt = alts[Math.floor(index / wraps.length) % alts.length]!
      const lead = Math.floor(index / 40) % 2 ? 'x ' : ''
      const tail = Math.floor(index / 80) % 2 ? ' y' : ''
      const nested = Math.floor(index / 160) % 2 ? '<em>' : ''
      const endNested = nested ? '</em>' : ''
      const shift = 'z'.repeat(Math.floor(index / 320) % 4)
      const content = `${shift}${lead}${nested}<img src="javascript:x" alt="${alt}">${endNested}${tail}`
      const text = `${shift}${lead}${nested}${alt.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}${endNested}${tail}`
      const result = read(`${open}${content}${close}`)
      const plain = read(`${open}${text}${close}`)
      expect(result.source, `${index}: ${content}`).toBe(plain.source)
      expect(result.diagnostics.map(entry => entry.code), `${index}: ${content}`)
        .not.toContain('field-unspellable')
      expect(result.diagnostics.map(entry => entry.code), `${index}: ${content}`)
        .not.toContain('structure-unspellable')
    }
  })
})
