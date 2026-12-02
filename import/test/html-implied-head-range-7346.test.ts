import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

function whitespaceLoss(input: string): { foreignType?: string, range?: unknown } {
  const losses = importDocument(input, { from: 'html' }).diagnostics
    .filter(entry => entry.code === 'import-whitespace-normalized')
  expect(losses).toHaveLength(1)
  return losses[0]!
}

describe('carve#7346: a bare run reports its own trimmed text', () => {
  it('attributes the implied-head example to the text before the paragraph', () => {
    const input = '<!doctype html><title>x</title> leading <p>x</p>'
    const result = importDocument(input, { from: 'html' })
    expect(result.source).toBe('leading\n\nx\n')
    expect(whitespaceLoss(input)).toMatchObject({
      foreignType: '#text', range: { startOffset: 32, endOffset: 40 },
    })
  })

  it('keeps the source range across 1000 head, text, whitespace and sibling variants', () => {
    const siblings = ['<p>x</p>', '<div>x</div>', '<h2>x</h2>', '<ul><li>x</li></ul>', '<section><p>x</p></section>']
    const wrappers = [['', ''], ['<div>', '</div>'], ['<section>', '</section>'],
      ['<div><section>', '</section></div>']]
    for (let index = 0; index < 1000; index++) {
      const title = `title${index % 10}`
      const label = `leading${Math.floor(index / 10) % 10}`
      const trailing = Math.floor(index / 100) % 2 === 0 ? ' ' : '\t'
      const sibling = siblings[Math.floor(index / 200)]!
      const [open, close] = wrappers[Math.floor(index / 20) % wrappers.length]!
      const invisible = index % 2 === 0 ? '' : '<!--note-->'
      const input = `<!doctype html><title>${title}</title>${open} ${label}${trailing}${invisible}${sibling}${close}`
      const startOffset = input.indexOf(label) - (open === '' ? 0 : 1)
      const endOffset = input.indexOf(label) + label.length + trailing.length
      expect(whitespaceLoss(input)).toMatchObject({
        foreignType: '#text', range: { startOffset, endOffset },
      })
    }
  })

  it('skips an empty inline element after the trimmed text', () => {
    const input = '<!doctype html><title>x</title> leading <em></em><p>x</p>'
    expect(whitespaceLoss(input)).toMatchObject({
      foreignType: '#text', range: { startOffset: 32, endOffset: 40 },
    })
  })

  it('skips source text inside a dropped raw span', () => {
    const input = '<!doctype html><title>x</title> leading <span data-carve-raw="html">hidden</span><p>x</p>'
    expect(whitespaceLoss(input)).toMatchObject({
      foreignType: '#text', range: { startOffset: 32, endOffset: 40 },
    })
  })

  it('skips source text inside a dropped footnote backlink', () => {
    const input = '<!doctype html><title>x</title> leading <a role="doc-backlink" href="#fn1">Back</a><p>x</p>'
    expect(whitespaceLoss(input)).toMatchObject({
      foreignType: '#text', range: { startOffset: 32, endOffset: 40 },
    })
  })

  it('attributes text from an unwrapped picture rather than the next text sibling', () => {
    const input = '<p><picture> leading </picture>tail</p>'
    const startOffset = input.indexOf(' leading ')
    expect(whitespaceLoss(input)).toMatchObject({
      foreignType: '#text', range: { startOffset, endOffset: startOffset + ' leading '.length },
    })
  })

  it('keeps the leading text source when a trailing break is also removed', () => {
    const input = '<p> lead<br></p>'
    expect(whitespaceLoss(input)).toMatchObject({
      foreignType: '#text', range: { startOffset: 3, endOffset: 8 },
    })
  })

  it('uses the removed break source before an invisible comment', () => {
    const input = '<p>lead<br><!--note--></p>'
    expect(whitespaceLoss(input)).toMatchObject({
      foreignType: 'br', range: { startOffset: 7, endOffset: 11 },
    })
  })

  it('uses trailing whitespace text before a removed break', () => {
    const input = '<p>x<br>\f</p>'
    expect(whitespaceLoss(input)).toMatchObject({
      foreignType: '#text', range: { startOffset: 8, endOffset: 9 },
    })
  })
})
