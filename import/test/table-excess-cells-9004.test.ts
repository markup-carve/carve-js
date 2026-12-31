import { describe, expect, it } from 'vitest'
import { CarveRenderError } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

type From = 'gfm' | 'markdown'
const HEAD = '| a | b |\n|---|---|\n'

function read(input: string, from: From = 'gfm') {
  const result = importDocument(input, { from })
  const bytes = new TextEncoder().encode(input)
  const losses = result.diagnostics.filter(entry => entry.channel === 'render-loss')
  return { source: result.source, losses, messages: losses.map(entry => entry.message),
    rows: losses.map(entry => new TextDecoder().decode(bytes.slice(entry.range!.startOffset, entry.range!.endOffset))) }
}

const message = (row: number, text: string): string => `Table row ${row} has more cells than its header; dropped: ${text}`

describe('cells of a GFM row beyond the header are reported (carve#9004, C2-T-085)', () => {
  it('reports a bare pipe in a code span and keeps the table as it was', () => {
    const { source, losses } = read(`${HEAD}| 1 | \`x | y\` |\n`)
    expect(source).toBe('|= a |= b |\n| 1 | `x |\n')
    expect(losses).toEqual([{ code: 'import-structure-repaired', severity: 'warning', channel: 'render-loss',
      foreignType: 'tableRow', message: message(2, 'y`'), sourceLine: 3, fidelity: 'dropped', confidence: 'exact',
      range: { startOffset: 20, endOffset: 35 } }])
  })

  it('refuses the file under strictLosses', () => {
    let error: unknown
    try { importDocument(`${HEAD}| 1 | \`x | y\` |\n`, { from: 'gfm', strictLosses: true }) } catch (thrown) { error = thrown }
    expect(error).toBeInstanceOf(CarveRenderError)
    expect((error as CarveRenderError).diagnostics.filter(entry => entry.channel === 'render-loss'))
      .toEqual([expect.objectContaining({ code: 'import-structure-repaired', range: { startOffset: 20, endOffset: 35 } })])
  })

  it('counts the loss past maxLosses under strictLosses, but not when it is allowed', () => {
    const input = `${HEAD}| 1 | 2 | 3 |\n`
    expect(() => importDocument(input, { from: 'gfm', strictLosses: true, maxLosses: 0 })).toThrow(CarveRenderError)
    const allowed = importDocument(input, { from: 'gfm', strictLosses: true, allowLosses: ['import-structure-repaired'] })
    expect(allowed.source).toBe('|= a |= b |\n| 1 | 2 |\n')
  })

  it('gives one entry for each such row, with every dropped cell', () => {
    const { source, losses, messages } = read(`${HEAD}| 1 | 2 | 3 | 4 |\n| 5 |\n6 | 7 | 8\n| 9 | 10 |\n`)
    expect(source).toBe('|= a |= b |\n| 1 | 2 |\n| 5 | |\n| 6 | 7 |\n| 9 | 10 |\n')
    expect(losses.map(entry => entry.range)).toEqual([{ startOffset: 20, endOffset: 37 }, { startOffset: 44, endOffset: 53 }])
    expect(messages).toEqual([message(2, '3 | 4'), message(4, '8')])
  })

  it.each<[string, string, string[], string[]]>([
    ['a quote, UTF-8 bytes and trailing space', 'ü\n\n> | a |\n> |---|\n> | ü | ß |  \n', ['| ü | ß |'], [message(2, 'ß')]],
    ['a list item', '- x\n\n  | a |\n  |---|\n  | 1 | 2 | \t\n', ['| 1 | 2 |'], [message(2, '2')]],
    ['an indented row', '| a |\n|---|\n   | 1 | 2 |\n', ['| 1 | 2 |'], [message(2, '2')]],
    ['an empty dropped cell', '| a |\n|---|\n| 1 | |\n', ['| 1 | |'], [message(2, '')]],
    ['an empty cell between others', '| a |\n|---|\n| 1 | 2 | | 4 |\n', ['| 1 | 2 | | 4 |'], [message(2, '2 |  | 4')]],
    ['a row without closing pipe at the end of the input', '| a |\n|---|\n| 1 | 2', ['| 1 | 2'], [message(2, '2')]],
    ['a byte-order mark', '\uFEFF| a |\n|---|\n| 1 | xyz |\n', ['| 1 | xyz |'], [message(2, 'xyz')]],
    ['CRLF lines', '| a |\r\n|---|\r\n| 1 | 2 |\r\n', ['| 1 | 2 |'], [message(2, '2')]],
    ['two tables', '| a |\n|---|\n| 1 | 2 |\n\n| a |\n|---|\n| 1 |\n| 3 | 4 |\n', ['| 1 | 2 |', '| 3 | 4 |'],
      [message(2, '2'), message(3, '4')]],
    ['authored slashes and references', '| a |\n|---|\n| 1\\\\|1 | `2\\\\|2` | [x\\|y] |\n\n[x\\|y]: /u\n',
      ['| 1\\\\|1 | `2\\\\|2` | [x\\|y] |'], [message(2, '`2\\\\|2` | [x\\|y]')]],
  ])('names the authored row and text: %s', (_name, input, rows, messages) => {
    const result = read(input)
    expect(result.rows).toEqual(rows)
    expect(result.messages).toEqual(messages)
  })

  it('places the loss of a fence behind a byte-order mark', () => {
    const { losses, rows } = read('\uFEFF```js title\nx\n```\n')
    expect(losses.map(entry => entry.code)).toEqual(['import-attribute-dropped'])
    expect(rows).toEqual(['title'])
  })

  it.each(['~~~js {1}\nx\n~~~\n', '```js{1}\nx\n```\n', '```js:line-numbers=3\nx\n```\n'])(
    'keeps the fence options behind a byte-order mark: %j', input => {
      const plain = importDocument(input, { from: 'gfm' })
      const marked = importDocument(`\uFEFF${input}`, { from: 'gfm' })
      expect(plain.source).toContain('{')
      expect(marked.source).toBe(plain.source)
      expect(marked.diagnostics).toEqual(plain.diagnostics)
    })

  it.each<[string, string, From]>([
    ['escaped pipes and a short row', `${HEAD}| 1 | \`x \\| y\` |\n| 2 |\n`, 'gfm'],
    ['a table in a code block', '```\n| a |\n|---|\n| 1 | 2 |\n```\n', 'gfm'],
    ['CommonMark, which has no tables', '| a |\n|---|\n| 1 | 2 |\n', 'markdown'],
  ])('reports nothing for %s', (_name, input, from) => {
    expect(read(input, from).losses).toEqual([])
  })
})
