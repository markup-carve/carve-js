import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

const fromGfm = (input: string) => importDocument(input, { from: 'gfm' })
const codes = (input: string): string[] => fromGfm(input).diagnostics.map(entry => entry.code)

describe('carve-js#5899: a definition whose title spans lines', () => {
  it('writes its references as the inline link a multiline title gets', () => {
    const input = '[l]: /u "t\nu"\n\n[l]\n'
    const source = fromGfm(input).source
    expect(source).toBe('[l](/u "t u")\n')
    expect(source).toBe(fromGfm('[l](/u "t\nu")\n').source)
    expect(render(source)).toBe('<p><a href="/u" title="t u">l</a></p>')
    expect(codes(input)).not.toContain('structure-unspellable')
    expect(codes(input)).toContain('import-whitespace-normalized')
    expect(codes(input)).not.toContain('field-unspellable')
  })

  it('covers every reference form, title delimiter and container', () => {
    expect(fromGfm("[l]: /u 't\nu'\n\n[l] [l][] [x][l] ![l]\n").source)
      .toBe('[l](/u "t u") [l](/u "t u") [x](/u "t u") ![l](/u "t u")\n')
    expect(fromGfm('[l]: /u (t\nu)\n\n[l]\n').source).toBe('[l](/u "t u")\n')
    expect(fromGfm('> [l]: /u "t\n> u"\n>\n> [l]\n').source).toBe('> [l](/u "t u")\n')
    expect(fromGfm('- [l]: /u "t\n  u"\n\n  [l]\n').source).toBe('- [l](/u "t u")\n')
  })

  it('keeps a one-line definition beside it and drops an unused one', () => {
    expect(fromGfm('[l]: /u "t\nu"\n[m]: /v\n\n[l] [m]\n').source).toBe('[l](/u "t u") [m]\n\n[m]: /v\n')
    expect(fromGfm('[l]: /u "t\nu"\n\nx\n').source).toBe('x\n')
  })

  it('keeps the reference form for a destination with a space, as 0.1.17 wrote it', () => {
    const input = '[r]: <a b>\n\n[r][]\n'
    expect(fromGfm(input).source).toBe('[r][]\n\n[r]: a%20b\n')
    expect(codes(input)).not.toContain('structure-unspellable')
  })
})
