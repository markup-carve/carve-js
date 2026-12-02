import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const OPEN = '<div class="line-block" data-carve-line-block="">'

function normalized(input: string): { foreignType?: string, range?: unknown }[] {
  return importDocument(input, { from: 'html' }).diagnostics
    .filter(entry => entry.code === 'import-whitespace-normalized')
}

it('carve#7384: reports whitespace removed at the end of a line-block stanza', () => {
  const input = `${OPEN}<p>z </p></div>`
  expect(importDocument(input, { from: 'html' }).source).toBe('::: |\nz\n:::\n')
  expect(normalized(input)).toMatchObject([{ foreignType: '#text', range: { startOffset: 52, endOffset: 54 } }])
})

it('keeps no-break spaces, form feeds, span edges and lines before a break unreported', () => {
  for (const body of ['z&nbsp;&nbsp;', 'z&#12;', 'z<em>x </em>', 'z <br>b', 'z <br> ', 'z&nbsp;', '&nbsp;', '&nbsp;&nbsp;',
    'x<br>&nbsp;&nbsp;']) {
    expect(normalized(`${OPEN}<p>${body}</p></div>`), body).toEqual([])
  }
})

it('reports the stanza-end text node across 1000 lead, tail, join, stanza, and column variants', () => {
  const leads = ['z', 'a b', 'x<br>z', 'ä', '&nbsp;z', '', '&nbsp;&nbsp;', '&nbsp;']
  const tails = [' ', '  ', '\t', ' \t ', '&nbsp; ']
  const joins = ['', '<!--c-->', '<picture>q</picture>', '<em>e</em>']
  const stanzas: [string, string][] = [['', ''], ['<p>s</p>', ''], ['', '<p>s</p>']]
  for (let index = 0; index < 1000; index++) {
    const lead = leads[index % 8]!
    const tail = tails[Math.floor(index / 8) % 5]!
    const join = joins[Math.floor(index / 40) % 4]!
    const [before, after] = stanzas[Math.floor(index / 160) % 3]!
    const shift = 'y'.repeat(Math.floor(index / 480) % 3)
    const head = `${OPEN}${before}<p>${shift}${lead}${join}`
    const input = `${head}${tail}</p>${after}</div>`
    const source = importDocument(input, { from: 'html' }).source
    expect(source, input).not.toMatch(/[ \t]\n/)
    // The range is the whole text node that holds the tail: everything after the last tag.
    const startOffset = Buffer.byteLength(head.slice(0, head.lastIndexOf('>') + 1))
    expect(normalized(input), input).toMatchObject([{
      foreignType: '#text', range: { startOffset, endOffset: Buffer.byteLength(head + tail) },
    }])
  }
})
