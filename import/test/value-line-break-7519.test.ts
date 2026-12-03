import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument, type Format } from '../src/index.ts'

const read = (input: string, from: Format = 'html') => {
  const { source, diagnostics } = importDocument(input, { from })
  return { source, codes: diagnostics.map(({ code }) => code).filter(code => !code.startsWith('markdown-')) }
}
const HINT = 'import-whitespace-normalized'
const BREAKS = ['\n', '\r\n', '\r']

describe('C2-M-052: a line break in an HTML attribute value is a space (carve#7519)', () => {
  it.each([
    ['<p>x <span title="a@b">t</span></p>', 'x [t]{title="a b"}\n'],
    ['<p title="a@b">x</p>', '{title="a b"}\nx\n'],
    ['<p id="a@b">x</p>', '{id="a b"}\nx\n'],
    ['<h2 id="a@b">x</h2>', '{id="a b"}\n== x\n'],
    ['<p>x <b title="a@b">t</b></p>', 'x *t*{title="a b"}\n'],
    ['<p>x <a title="a@b">t</a></p>', 'x [t]{title="a b"}\n'],
    ['<p>x <a href="/o" rel="a@b">t</a></p>', 'x [t](/o){rel="a b"}\n'],
    ['<p>x <img src="/o" alt="t" data-q="a@b"></p>', 'x ![t](/o){data-q="a b"}\n'],
    ['<p><abbr title="a@b">HT</abbr> x</p>', '[HT]{abbr="a b"} x\n'],
    ['<p><time datetime="a@b">x</time></p>', '[x]{time="a b"}\n'],
    ['<pre title="a@b"><code>x</code></pre>', '``` "a b"\nx\n```\n'],
    ['<ul><li title="a@b">x</li></ul>', '-{title="a b"} x\n'],
    ['<table><tr><td title="a@b">x</td></tr></table>', '|{title="a b"} x |\n'],
    ['<p style="color:red;@top:1px">x</p>', '{style="color:red; top:1px"}\nx\n'],
  ])('%s', (html, source) => {
    for (const end of [...BREAKS, '&#10;', '&#13;']) expect(read(html.replace('@', end)), end).toEqual({ source, codes: [HINT] })
  })

  it('reports each value once, and no value that reads without its line break', () => {
    expect(read('<p>x <span data-a="a\nb" data-b="c\n\nd">t</span></p>'))
      .toEqual({ source: 'x [t]{data-a="a b" data-b="c  d"}\n', codes: [HINT, HINT] })
    expect(read('<h1 id="a\nb" data-carve-generated-id>H</h1>')).toEqual({ source: '= H\n', codes: [] })
    expect(read('<p><span class="comment-start" data-comment-id="a\nb">c</span>x'
      + '<span class="comment-end" data-comment-id="a\nb"></span></p>').codes).not.toContain(HINT)
    expect(read('<p class="a\nb">x</p>')).toEqual({ source: '{.a .b}\nx\n', codes: [] })
    expect(read('<p>x <img src="/o" alt="a\nb"></p>')).toEqual({ source: 'x ![a\nb](/o)\n', codes: [] })
  })

  it('reports a value that the search for the end of a ranged comment reads first', () => {
    const { source, codes } = read('<p><span class="comment-start" data-comment-id="1">c</span>x'
      + '<span class="comment-end" data-comment-id="1"></span> <span title="a\nb"></span><img src="/o" alt="t" title="c\nd"></p>')
    expect(source).toContain('title="a b"')
    expect(codes.filter(code => code === HINT)).toHaveLength(2)
    expect(codes).not.toContain('field-unspellable')
  })
})

describe('a line break in a Markdown title is a space (carve#7519)', () => {
  it.each([
    ['x [t](/o "a@b")', 'x [t](/o "a b")\n'], ['x ![t](/o "a@b")', 'x ![t](/o "a b")\n'], ['[t](/o (a@b))', '[t](/o "a b")\n'],
    ['> [t](/o "a@> b")', '> [t](/o "a b")\n'], ['- [t](/o "a@  b")', '- [t](/o "a b")\n'],
    ['[l]: /u "a@b"\n\n[l]', '[l](/u "a b")\n'], ['x [t](/o "a&#10;b")', 'x [t](/o "a b")\n'],
  ])('%j', (input, source) => {
    for (const from of ['markdown', 'gfm'] as const) for (const end of BREAKS) {
      expect(read(input.replaceAll('@', end), from), `${from} ${JSON.stringify(end)}`).toEqual({ source, codes: [HINT] })
    }
  })

  it('gives a tree that renders as its source', () => {
    const { document, source } = importDocument('x [t](/o "a\nb")', { from: 'gfm' })
    expect(render(document)).toBe(render(source))
  })
})
