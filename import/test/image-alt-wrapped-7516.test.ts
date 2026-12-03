import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument, type Format } from '../src/index.ts'

const HINT = 'import-whitespace-normalized'
const read = (input: string, from: Format = 'html') => {
  const { source, diagnostics } = importDocument(input, { from })
  return { source, codes: diagnostics.map(({ code }) => code) }
}

describe('C2-M-023, C2-B-197: an image whose alt text wraps is no block image (carve#7516)', () => {
  it.each(['gfm', 'markdown', 'djot'] as const)('%s keeps the line break', from => {
    const result = importDocument('![a\nb](/o)\n', { from })
    expect(result.source).toBe('![a\nb](/o)\n')
    expect(result.diagnostics.filter(({ channel }) => channel !== 'import-assessment')).toEqual([])
    expect(result.document.children).toEqual([{ type: 'paragraph', children: [{ type: 'image', src: '/o', alt: 'a\nb' }] }])
    expect(render(result.source)).toBe('<p><img src="/o" alt="a\nb"></p>')
  })

  it.each([
    ['<p>a</p><p><img src="/o" alt="a\nb"></p>', 'a\n\n![a\nb](/o)\n'],
    ['<img src="/o" alt="a\nb"><img src="/p" alt="c">', '![a\nb](/o)\n\n![c](/p)\n'],
    ['<p class="c"><img src="/o" alt="a\nb"></p>', '{.c}\n![a\nb](/o)\n'],
    ['<ul><li><img src="/o" alt="a\nb"></li><li>x</li></ul>', '- ![a\n  b](/o)\n- x\n'],
    ['<figure class="w"><img src="/o" alt="a\nb" class="k"></figure>', '{.w}\n![a\nb](/o){.k}\n'],
  ])('%j', (html, source) => {
    expect(read(html)).toEqual({ source, codes: [] })
  })
})

describe('C2-M-050: the lines of an alt text', () => {
  it.each([['a\n   b'], ['a \t\n\tb'], ['a\n\n \nb'], ['a&#13;\nb']])('%j', alt => {
    expect(read(`<p><img src="/o" alt="${alt}"></p>`)).toEqual({ source: '![a\nb](/o)\n', codes: [HINT] })
  })
})

describe('an alt text that has to stand on one line', () => {
  it('C2-M-043: of a captioned image', () => {
    expect(read('<figure><img src="/o" alt="a\n  b"><figcaption>C</figcaption></figure>'))
      .toEqual({ source: '![a b](/o)\n^ C\n', codes: [HINT, HINT] })
  })

  it('C2-M-038: in a table cell', () => {
    expect(read('<table><tr><th>h</th></tr><tr><td><em><img src="/o" alt="a\nb"></em></td></tr></table>'))
      .toEqual({ source: '|= h |\n| /![a b](/o)/ |\n', codes: [HINT] })
  })
})

const ALTS = ['a\nb', '\nb', 'b\n', '\n', 'a\nb\nc', 'a\n  b', 'a \nb', 'a\n\nb', 'a\\\nb', 'a\\ \nb', 'a]\n[b', 'a\n- b', 'a\n= b',
  'a\n> b', 'a\n%% b', 'a\n```\nb', 'a\n^ c', 'a\n| b |', 'a\n{.c}', 'a\n:::', 'a\n[^1]: x', 'a\n1. b', 'a\n---', '*a\nb*', 'a\n b']
const TAILS = ['', ' title="t"', ' class="k"', ' id="i"', ' data-carve-ref="r"']
const HOSTS: [string, string][] = [
  ['', ''], ['<p>', '</p>'], ['<p>x ', '</p>'], ['<p>', ' y</p>'], ['<p>x ', ' y</p>'], ['<p class="c">', '</p>'],
  ['<p><a href="/l">', '</a></p>'], ['<p><em>', '</em></p>'],
  ['<ul><li>', '</li><li>x</li></ul>'], ['<ul><li><p>', '</p></li></ul>'],
  ['<blockquote>', '</blockquote>'], ['<dl><dt>t</dt><dd>', '</dd></dl>'], ['<h2>', '</h2>'], ['<div class="d">', '</div>'],
  ['<figure>', '</figure>'], ['<figure>', '<figcaption>C</figcaption></figure>'],
  ['<figure><p>', '</p><figcaption>C</figcaption></figure>'],
  ['<figure><a href="/l">', '</a><figcaption>C</figcaption></figure>'],
  ['<figure><img src="/q" alt="q">', '<figcaption>C</figcaption></figure>'],
  ['<table><tr><th>h</th></tr><tr><td>', '</td></tr></table>'],
  ['<table><caption>', '</caption><tr><td>h</td></tr></table>'],
]

it.each(HOSTS)('imports each wrapped alt text in %s%s without a loss', (open, close) => {
  for (const alt of ALTS) for (const tail of TAILS) {
    // carve#7523: the writer does not escape a list marker that starts a line of an alt text in an item.
    if (/<(?:li|dd)>/u.test(open) && /\n(?:-|1\.) /u.test(alt)) continue
    const html = `<p>p</p>${open}<img src="/o" alt="${alt}"${tail}>${close}`
    const { document, source, diagnostics } = importDocument(html, { from: 'html' })
    expect(diagnostics.filter(({ severity }) => severity !== 'hint'), html).toEqual([])
    expect(render(source), html).toBe(render(document))
  }
})

/** Each wrapped image in inline and reference form, in a link, beside text and in a container. */
function* wrappedImages(labels: string[]): Generator<string> {
  const forms = [['(/o)', ''], ['(/o "t")', ''], ['[r]', '\n[r]: /o\n'], ['[]', '\n[LABEL]: /o\n'], ['', '\n[LABEL]: /o\n']]
  const around = [['', ''], ['[', '](/l)'], ['[x ', ' y](/l)'], ['*', '*']]
  const beside = [['', ''], ['x ', ' y'], ['x\n', ''], ['', '\ny'], ['', '\n![c](/d)']]
  const texts = labels.flatMap(label => forms.flatMap(([tail, after]) => around.flatMap(([open, close]) =>
    beside.map(([left, right]) => [`${left}${open}![${label}]${tail}${close}${right}`, after!.replace('LABEL', label.replace('\n', ' '))]))))
  for (const [text, after] of texts) for (const [first, rest] of [['', ''], ['- ', '  '], ['> ', '> ']]) {
    yield `${first}${text!.replaceAll('\n', `\n${rest}`)}\n${after}`
  }
}

it.each(['gfm', 'markdown', 'djot'] as const)('%s imports each wrapped image without a loss', from => {
  // djot.js does not resolve a collapsed reference with a formatted label.
  for (const input of wrappedImages(from === 'djot' ? ['a b\nc'] : ['a b\nc', '*a\nb*'])) {
    const { document, source, diagnostics } = importDocument(input, { from })
    expect(diagnostics.filter(({ channel, severity }) => channel !== 'import-assessment' && severity !== 'hint'), input).toEqual([])
    expect(render(source), input).toBe(render(document))
  }
})
