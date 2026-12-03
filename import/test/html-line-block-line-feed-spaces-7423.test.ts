import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const OPEN = '<div class="line-block" data-carve-line-block="">'
const AROUND = 'HTML whitespace around a line ending removed'
const EDGE = 'Whitespace at the edge of a block removed'

function read(body: string): { source: string, entries: [string, number | undefined, number | undefined][] } {
  const { source, diagnostics } = importDocument(`${OPEN}<p>${body}</p></div>`, { from: 'html' })
  return { source, entries: diagnostics.map(({ message, range }) => [message, range?.startOffset, range?.endOffset]) }
}

it('carve#7423: keeps the spaces read from no-break spaces before a stanza-end line feed', () => {
  const kept = read('y&nbsp;&nbsp;').source
  expect(read('y&nbsp;&nbsp;\n ')).toEqual({ source: kept, entries: [[AROUND, 52, 67], [EDGE, 52, 67]] })
  expect(read('y&nbsp;&nbsp;\n')).toEqual({ source: kept, entries: [[EDGE, 52, 66]] })
})

it('carve#7431: reads the line feeds and spaces after a <br> as one line feed', () => {
  const source = '::: |\na\nb\n:::\n'
  expect(read('a<br> \nb')).toEqual({ source, entries: [[AROUND, 57, 60]] })
  for (const gap of ['\n\n', '\n \n', '\t\n', ' \n ', '\r\n\r\n', '\n ', ' <!--c-->\n']) {
    const { source: written, entries } = read(`a<br>${gap}b`)
    expect(written, JSON.stringify(gap)).toBe(source)
    expect(entries.filter(([message]) => message === AROUND), JSON.stringify(gap)).toHaveLength(1)
  }
})

it('keeps the line feed of a render silent and a space without a line feed as content', () => {
  expect(read('a<br>\nb')).toEqual({ source: '::: |\na\nb\n:::\n', entries: [] })
  expect(read('a<br> b')).toEqual({ source: '::: |\na\n b\n:::\n', entries: [] })
  expect(read('a<br>\n<em>b</em>')).toEqual({ source: '::: |\na\n/b/\n:::\n', entries: [] })
})
