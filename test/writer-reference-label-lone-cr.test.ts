// C2-W-016, C2-L-049: a reference label whose line ends in a lone CR has no verbatim spelling; the writer writes the
// label from its key instead of dropping the CR. Found by the engine gate's format proptest (carve-js#5716).
import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual } from '../src/index.ts'

function format(source: string, normalize: boolean): string {
  const written = formatWithDiagnostics(source, { normalize })
  expect(written.diagnostics, JSON.stringify(source)).toEqual([])
  expect(treesEqual(parse(written.source), parse(source)), `${JSON.stringify(source)} -> ${JSON.stringify(written.source)}`)
    .toBe(true)
  return written.source
}

describe('reference labels with a lone CR at a line end', () => {
  it.each([false, true])('normalize=%s: the label is written from the key', (normalize) => {
    expect(format('[][\r\r\n]', normalize)).toBe('[][\r]\n')
    expect(format('[][x\r \n]', normalize)).toBe('[][x\r]\n')
    expect(format('[a][b\r\r\nc]\n\n[b\r c]: /u\n', normalize)).toBe('[a][b\r c]\n\n[b\r c]: /u\n')
    expect(format('> [][x\r\r\n> y]\n', normalize)).toBe('> [][x\r y]\n')
    expect(format('- [a][x\r\r\n  y]\n', normalize)).toBe('- [a][x\r y]\n')
  })

  it('a CR LF line end inside a label keeps the verbatim label', () => {
    expect(format('[a][b\r\nc]\n\n[b c]: /u\n', false)).toBe('[a][b\nc]\n\n[b c]: /u\n')
  })
})
