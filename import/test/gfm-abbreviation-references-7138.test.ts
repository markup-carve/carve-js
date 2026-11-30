import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const definitions = '[x]: /url "T"\n[foo]: /f\n[y]: /i.png'
const written = '[x]: /url "T"\n\n[foo]: /f\n\n[y]: /i.png\n'

describe('reference links in GFM abbreviation expansions (carve#7138)', () => {
  // carve-js 0.1.17 markdownToCarve().
  it.each([
    ['[foo][x]', '[foo][x]'],
    ['[foo][]', '[foo][]'],
    ['[foo]', '[foo][]'],
    ['[Foo][X]', '[Foo][x]'],
    ['![i][y]', '![i][y]'],
    ['![y][]', '![y][y]'],
    ['![y]', '![y][y]'],
    ['[a *b*][x]', '[a /b/][x]'],
    ['[`c`][x]', '[`c`][x]'],
    ['[foo] [x]', '[foo][] [x][]'],
    ['[_u_][foo]', '[/u/][foo]'],
    ['![*alt*][y]', '![alt][y]'],
    ['[foo][x] and [x](/inline) `code`', '[foo][x] and [x](/inline) `code`'],
    ['[foo][x] *em* [foo][x]', '[foo][x] /em/ [foo][x]'],
  ])('writes %j as the released importer did', (input, expected) => {
    const result = importDocument(`*[A]: ${input}\n\n${definitions}\n\nA\n`, { from: 'gfm' })
    expect(result.source).toBe(`*[A]: ${expected}\n\nA\n\n${written}`)
  })

  it('keeps the reference link of the reported document', () => {
    expect(importDocument('*[A]: [foo][x]\n\n[x]: /url\n\nA\n', { from: 'gfm' }).source)
      .toBe('*[A]: [foo][x]\n\nA\n\n[x]: /url\n')
  })

  it('does not pair a restored expansion link with a later document link', () => {
    expect(importDocument('*[A]: [foo][foo]\n\n[foo]: /f\n\nA [foo][]\n', { from: 'gfm' }).source)
      .toBe('*[A]: [foo][foo]\n\nA [foo][]\n\n[foo]: /f\n')
  })

  it('reads an expansion inside a block quote', () => {
    expect(importDocument(`> *[A]: [foo][x]\n\n${definitions}\n\nA [foo][x]\n`, { from: 'gfm' }).source)
      .toBe(`>\n\n*[A]: [foo][x]\n\nA [foo][x]\n\n${written}`)
  })

  it('reads a definition line that follows paragraph text', () => {
    expect(importDocument(`Para\n*[A]: [foo][x]\n\n${definitions}\n\nA\n`, { from: 'gfm' }).source)
      .toBe(`Para\n\n*[A]: [foo][x]\n\nA\n\n${written}`)
  })
})
