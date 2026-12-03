// carve#7458: a GFM reference whose form has no Carve spelling must not refuse the import.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

const gfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('a reference whose written text has an escape is written in full', () => {
  for (const text of ["What's new", 'say "x"', 'see @bob', 'a -- b', 'a...b', ':smile:', 'a /b/ c']) {
    for (const tail of ['', '[]']) {
      it(`[${text}]${tail}`, () => {
        const source = gfm(`See [${text}]${tail}.\n\n[${text}]: /u\n`)
        expect(source).toContain(`][${text}]`)
        expect(render(source)).toContain('<a href="/u">')
      })
    }
  }

  it('keeps the form of text without an escape', () => {
    const input = '[PR #12], [v1.0.0][], [foo_bar] and [C++]\n\n[PR #12]: /a\n\n[v1.0.0]: /b\n\n[foo_bar]: /c\n\n[C++]: /d\n'
    expect(gfm(input)).toBe(input)
  })
})

describe('a shortcut image alone in a paragraph keeps its form', () => {
  for (const [name, before] of [['at the top', ''], ['in a quote', '> '], ['in an item', '- ']] as const) {
    it(name, () => {
      expect(gfm(`${before}![logo]\n\n[logo]: /u\n`)).toBe(`${before}![logo]\n\n[logo]: /u\n`)
    })
  }

  it('keeps a collapsed image a block image', () => {
    expect(gfm('![logo][]\n\n[logo]: /u\n')).toBe('![logo][]\n\n[logo]: /u\n')
  })
})
