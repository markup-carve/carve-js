import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const gfm = (input: string): ReturnType<typeof importDocument> => importDocument(input, { from: 'gfm' })
const unspellable = (result: ReturnType<typeof importDocument>): string[] =>
  result.diagnostics.map(entry => entry.code).filter(code => code.endsWith('-unspellable'))

describe('carve-js#5894: a GFM reference with a formatted label', () => {
  it('keeps the link in the full form where the collapsed or shortcut form does not fold to the key', () => {
    for (const input of ['[*a*]\n\n[*a*]: /u\n', '[*a*][]\n\n[*a*]: /u\n']) {
      const result = gfm(input)
      expect(result.source, input).toBe('[/a/][*a*]\n\n[*a*]: /u\n')
      expect(unspellable(result), input).toEqual([])
      expect(render(result.source)).toBe('<p><a href="/u"><em>a</em></a></p>')
    }
    const strike = gfm('[~a~_b_~]\n\n[~a~_b_~]: /u\n')
    expect(strike.source).toMatch(/^\[.+\]\[~a~_b_~\]\n\n\[~a~_b_~\]: \/u\n$/u)
    expect(unspellable(strike)).toEqual([])
    // 0.1.17 wrote `[/a/][]` here, which reads back as text.
    expect(gfm('[_a_][]\n\n[_a_]: /u\n').source).toBe('[/a/][_a_]\n\n[_a_]: /u\n')
  })

  it('keeps the authored form of a plain label (carve#7070)', () => {
    expect(gfm('[a]\n\n[a]: /u\n').source).toBe('[a]\n\n[a]: /u\n')
    expect(gfm('[a][]\n\n[a]: /u\n').source).toBe('[a][]\n\n[a]: /u\n')
  })
})
