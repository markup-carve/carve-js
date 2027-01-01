import { describe, expect, it } from 'vitest'
import { importDocument } from '../../public/formats.ts'

/** The last block of the imported source, which holds the links of each row. */
function links(input: string): string {
  return importDocument(input, { from: 'gfm' }).source.trimEnd().split('\n\n').at(-1)!
}

describe('GFM import: a fragment that is the GitHub anchor of a heading (carve#8811)', () => {
  it('takes the id of the repeated heading and reports it', () => {
    const result = importDocument('# X\n\n# X\n\n[a](#x) [b](#x-1)\n', { from: 'gfm' })
    expect(result.source).toBe('= X\n\n= X\n\n[a](#X) [b](#X-2)\n')
    expect(result.diagnostics.filter(row => row.code === 'link-fragment-case-rewritten').map(row => row.message)).toEqual([
      'Rewrote link fragment #x to #X, the one heading id it matches without regard to case.',
      'Rewrote link fragment #x-1 to #X-2, the id of the heading with that GitHub anchor.',
    ])
  })

  it.each([
    ['three equal headings', '# X\n\n# X\n\n# X\n\n[a](#x) [b](#x-1) [c](#x-2)\n', '[a](#X) [b](#X-2) [c](#X-3)'],
    ['a heading `X-1` behind two headings `X`', '# X\n\n# X\n\n# X-1\n\n[a](#x-1) [b](#x-1-1)\n', '[a](#X-2) [b](#X-1)'],
    ['a heading `X-1` between two headings `X`', '# X\n\n# X-1\n\n# X\n\n[a](#x-1) [b](#x-2)\n', '[a](#X-1) [b](#X-2)'],
    ['an equal id of another heading (carve#8832)', '# x\n\n# x\n\n# x-1\n\n[a](#x-1) [b](#x-1-1)\n', '[a](#x-2) [b](#x-1)'],
    ['three headings in lower case, whose numbers differ on GitHub', '# x\n\n# x\n\n# x\n\n[a](#x) [b](#x-1) [c](#x-2) [d](#x-3)\n',
      '[a](#x) [b](#x-2) [c](#x-3) [d](#x-3)'],
    ['a raw HTML id that is the anchor of a heading',
      '# x\n\n# x\n\n<i id="x-1">a</i> <a name="x">b</a>\n\n[a](#x) [b](#x-1)\n', '[a](#x) [b](#x-1)'],
    ['case, where a repeated heading does not count', '# Foo Bar\n\n# Foo Bar\n\n[a](#FOO-BAR) [b](#FOO-BAR-2) [c](#Foo-Bar-2)\n',
      '[a](#Foo-Bar) [b](#FOO-BAR-2) [c](#Foo-Bar-2)'],
    ['case, where several headings match', '# Foo\n\n# FOO\n\n[a](#fOO) [b](#FOO)\n', '[a](#fOO) [b](#FOO)'],
    ['a raw HTML id', '# X\n\n# X\n\n<a id="x-1"></a>\n\n[b](#x-1)\n', '[b](#x-1)'],
    ['dots, code and a link', '# v1.2 `a.b` [Li.nk](u)\n\n[x](#v12-ab-link)\n', '[x](#v1-2-a-b-Li-nk)'],
    ['an emoji and umlauts', '# 🚀 Über uns!\n\n# 🚀 Über uns!\n\n[x](#-über-uns) [y](#-%C3%BCber-uns-1)\n',
      '[x](#🚀-Über-uns) [y](#🚀-Über-uns-2)'],
    ['an image', '# ![l](a.png) Title\n\n[x](#-title)\n', '[x](#l-Title)'],
    ['containers', '> # X\n\n- # X\n\n[b](#x-1)\n', '[b](#X-2)'],
    ['a raw HTML heading, which takes a number', '<h1>X</h1>\n\n# X\n\n# X\n\n[b](#x-1) [c](#x-2)\n', '[b](#X) [c](#X-2)'],
    ['a raw HTML heading with spaces, which GitHub keeps', '<h1> X </h1>\n\n# X\n\n# X\n\n[b](#x-1)\n', '[b](#X-2)'],
    ['a raw HTML heading inside a link', '<a id="t"><h1>X</h1></a>\n\n# X\n\n# X\n\n[b](#x-1)\n', '[b](#X)'],
    ['a raw HTML heading in a cell', '| <h1>&#88;</h1> |\n|---|\n\n# X\n\n[b](#x-1)\n', '[b](#X)'],
    ['a raw HTML heading over several blocks',
      '<h1 title="a>b">\n\nX <!-- <h2>c</h2> -->\n\n</h1>\n\n# X\n\n# X\n\n[b](#x-1)\n', '[b](#X-2)'],
    ['a code block in a raw HTML heading', '<h2>\n\n    d\n\n</h2>\n\n# d\n\n[b](#d-1)\n', '[b](#d)'],
    ['a reference to a control character', '<h1>a&#150;</h1>\n\n# a\n\n[b](#a-1)\n', '[b](#a)'],
    ['a reference to a null character', '<h1>&#0;a</h1>\n\n# a\n\n[b](#a-1)\n', '[b](#a)'],
    ['a single heading that composes without its mark', '# e!\u0301\n\n[b](#\u00e9)\n', '[b](#e-\u0301)'],
    ['a comment in a raw HTML heading', '<h1>X\n\n<!-- c -->\n\n# X\n\n[b](#x-1)\n', '[b](#X)'],
    ['a `<` before a letter that is not ASCII', '<h2>x<\u017f></h2>\n\n# X\n\n# X\n\n[b](#x-1)\n', '[b](#X-2)'],
    ['a tag name that goes on', '<div>\n<h1\u00a0>a</h1><h1\u000b>a</h1>\n</div>\n\n# a\n\n[b](#a-1)\n', '[b](#a-1)'],
    ['a raw HTML heading that holds a block', '<h1><p>X</p></h1>\n\n# X\n\n# X\n\n[b](#x-1)\n', '[b](#X)'],
    ['a text that composes only in lower case', '# J\u030c\n\n# J\u030c\n\n[b](#\u01f0-1)\n', '[b](#J\u030c-2)'],
    ['a reference definition', '# X\n\n# X\n\n[a][r]\n\n[r]: #x-1\n', '[r]: #X-2'],
    ['ids that differ in case only', '# Foo\n\n# FOO\n\n[a](#foo) [b](#foo-1)\n', '[a](#Foo) [b](#FOO)'],
  ])('%s', (_name, input, expected) => {
    expect(links(input)).toBe(expected)
  })

  it('counts the headings of notes behind those of the body', () => {
    expect(importDocument('[^1]: # X\n\nq[^1]\n\n# X\n\n[b](#x-1)\n', { from: 'gfm' }).source).toContain('[b](#X-2)')
  })

  it('leaves a link to a heading of a note where a note refers to another, which GitHub counts in source order', () => {
    const input = '# X\n\nq[^a]\n\n[^a]: # X\n\n    see[^c]\n\nr[^b]\n\n[^b]: # X\n\n[^c]: # X\n\n[2](#x-2) [1](#x-1)\n'
    expect(importDocument(input, { from: 'gfm' }).source).toContain('[2](#x-2) [1](#x-1)')
  })

  it('reads raw HTML nested deeper than the call stack', () => {
    expect(links(`${'<div>'.repeat(6000)}<h1>X</h1>\n\n# X\n\n[b](#x-1)\n`)).toBe('[b](#X)')
  })

  it('leaves the links of an HTML import alone', () => {
    const source = importDocument('<h1>X</h1><h1>X</h1><p><a href="#x-1">b</a></p>', { from: 'html' }).source
    expect(source).toContain('[b](#x-1)')
  })
})
