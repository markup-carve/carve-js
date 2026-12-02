import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const OPEN = '<div class="line-block" data-carve-line-block="">'

function normalized(input: string): { foreignType?: string, range?: unknown }[] {
  return importDocument(input, { from: 'html' }).diagnostics
    .filter(entry => entry.code === 'import-whitespace-normalized')
}

it('carve#7373: attributes a line-block line-ending loss to the changed text node', () => {
  const input = `${OPEN}<p>a<picture> b </picture>\nc</p></div>`
  expect(importDocument(input, { from: 'html' }).source).toBe('::: |\na b\nc\n:::\n')
  expect(normalized(input)).toMatchObject([{
    foreignType: '#text', range: { startOffset: 62, endOffset: 65 },
  }])
})

it('keeps the changed text range across 1000 line-block join, lead, tail, line, and column variants', () => {
  const joins: [string, string][] = [['<picture>', '</picture>'], ['<!--x-->', '']]
  const leads = ['a', '', 'a b', 'x<br>a', 'ä']
  const tails = [' b ', ' b  ', 'b ', ' b\t', ' q b ']
  const afters = ['\nc', '\n']
  for (let index = 0; index < 1000; index++) {
    const [open, close] = joins[index % 2]!
    const lead = leads[Math.floor(index / 2) % 5]!
    const tail = tails[Math.floor(index / 10) % 5]!
    const after = afters[Math.floor(index / 50) % 2]!
    const shift = 'y'.repeat(Math.floor(index / 100) % 5)
    const stanza = Math.floor(index / 500) === 1 ? '<p>z</p>' : ''
    const before = `${OPEN}${stanza}<p>${shift}${lead}${open}`
    const input = `${before}${tail}${close}${after}</p></div>`
    const startOffset = Buffer.byteLength(before)
    // After a comment the line feed and the next line sit in the same text node.
    const changed = close === '' ? tail + after : tail
    const entries = [{ foreignType: '#text', range: { startOffset, endOffset: startOffset + Buffer.byteLength(changed) } }]
    // carve#7411: a line feed that ends the stanza is removed at the text node that holds it (C2-M-018).
    if (after === '\n') {
      // After a comment the line feed shares the tail's text node; after `</picture>` it is a text node of its own.
      const lineFeed = Buffer.byteLength(before + tail + close)
      entries.push(close === '' ? entries[0]! : { foreignType: '#text', range: { startOffset: lineFeed, endOffset: lineFeed + 1 } })
    }
    expect(normalized(input), input).toMatchObject(entries)
  }
})
