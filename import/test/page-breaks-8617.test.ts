// carve#8617: the page pass of the `word` and `google-docs` adapters (C2-M-122 to C2-M-124). The rows are the clause cases
// CC-8748 to CC-8765. The Word inputs are typed by hand in the shape Word writes, not captured from Word.
import { describe, expect, it } from 'vitest'
import { importDocument, type Adapter } from '../src/index.ts'

interface Row { id: string, adapter: Adapter, html: string, source: string, codes?: string[], rawHtml?: boolean }

const ROWS: Row[] = [
  { id: 'CC-8748', adapter: 'word',
    html: '<!--StartFragment--><p class=MsoNormal>One</p><span>'
      + '<br clear=all style="mso-special-character:line-break;page-break-before:always"></span><p class=MsoNormal>Two</p>'
      + '<!--EndFragment-->',
    source: "One\n\n{.page-break}\n***\n\nTwo\n",
    codes: ['import-element-dropped', 'import-element-dropped'] },
  { id: 'CC-8749', adapter: 'word',
    html: '<p>One</p><p class=MsoNormal><b><span lang=EN-US style="font-size:12.0pt">'
      + '<br clear=all style="mso-special-character:line-break;page-break-before:always"></span></b><o:p></o:p></p><p>Two'
      + '</p>',
    source: "One\n\n{.page-break}\n***\n\nTwo\n" },
  { id: 'CC-8750', adapter: 'google-docs',
    html: '<b id="docs-internal-guid-1" style="font-weight:normal"><p>One</p><p style="break-before:page;line-height:1.38">Two</p></b>',
    source: "One\n\n{.page-break}\n***\n\n{style=line-height:1.38}\nTwo\n" },
  { id: 'CC-8751', adapter: 'generic',
    html: '<p>One</p><p style="break-before:page">Two</p>',
    source: "One\n\n{style=break-before:page}\nTwo\n" },
  { id: 'CC-8752', adapter: 'word',
    html: '<h1 style="page-break-after:always">One</h1><p style="break-after:page">Two</p><p>Three</p>',
    source: "= One\n\n{.page-break}\n***\n\nTwo\n\n{.page-break}\n***\n\nThree\n" },
  { id: 'CC-8753', adapter: 'word',
    html: '<p style="page-break-before:always;page-break-before:auto">One</p>'
      + '<p style="BREAK-BEFORE: Page ! important; break-before:auto; color:red">Two</p>'
      + '<p style="page-break-before:left">Three</p>',
    source: "{style=page-break-before:always;page-break-before:auto}\nOne\n\n{.page-break}\n***\n\n"
      + "{style=color:red}\nTwo\n\n{style=page-break-before:left}\nThree\n" },
  { id: 'CC-8754', adapter: 'word',
    html: '<p>A</p><hr style="page-break-before:always"><p>B</p>'
      + '<hr class="x" style="page-break-before:always;page-break-after:always;color:red"><p>C</p>',
    source: "A\n\n{.page-break}\n***\n\nB\n\n{.x .page-break style=color:red}\n***\n\nC\n" },
  { id: 'CC-8755', adapter: 'word',
    html: '<table><tr><td><p style="page-break-before:always">a</p></td><td>b</td></tr></table>',
    source: "| a | b |\n",
    codes: ['structure-unspellable'] },
  { id: 'CC-8756', adapter: 'word',
    html: '<p>One<br style="page-break-before:always">Two</p>',
    source: "One\\\nTwo\n",
    codes: ['field-unspellable'] },
  { id: 'CC-8757', adapter: 'word',
    html: '<ol><li>a</li><li style="page-break-before:always">b</li><li><p>c</p><p style="page-break-before:always">d</p></li></ol>',
    source: ". a\n\n.{style=page-break-before:always} b\n\n. c\n\n  {.page-break}\n  ***\n\n  d\n" },
  { id: 'CC-8758', adapter: 'word',
    html: '<p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">1.</span>a</p>'
      + '<p style="page-break-before:always;mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">2.</span>b</p>',
    source: ". a\n\n{.page-break}\n***\n\n{start=2}\n. b\n" },
  { id: 'CC-8759', adapter: 'word',
    html: "<p style=\"page-break-after:always\">One</p>\n<p style=\"page-break-before:always\">Two</p>",
    source: "One\n\n{.page-break}\n***\n\nTwo\n" },
  { id: 'CC-8760', adapter: 'word',
    html: '<p>One</p><div id="x" style="page-break-before:always"></div><p>Two</p>',
    source: "One\n\n{.page-break}\n***\n\n{#x}\n:::\n\n:::\n\nTwo\n" },
  { id: 'CC-8761', adapter: 'word',
    html: '<p>Data<a href="#_ftn1" name="_ftnref1">[1]</a></p><br style="page-break-before:always"><hr><div id="ftn1"><p>'
      + '<a href="#_ftnref1" name="_ftn1">[1]</a> Note.</p></div>',
    source: "Data[^1]\n\n[^1]: Note.\n" },
  { id: 'CC-8762', adapter: 'word', rawHtml: true,
    html: '<p>One</p><div style="page-break-before:always"><!-- keep --></div><p>Two</p>',
    source: "One\n\n{.page-break}\n***\n\n```=html\n<!-- keep -->\n```\n\nTwo\n" },
  { id: 'CC-8763', adapter: 'google-docs',
    html: 'One<br style="page-break-before:always">Two',
    source: "One\n\n{.page-break}\n***\n\nTwo\n" },
  { id: 'CC-8764', adapter: 'word',
    html: "<p style=\"background:url(a;page-break-before:always;b);color:red\">One</p>"
      + "<p style=\"font-family:'a;b';page-break-before:always\">Two</p>",
    source: "{style=background:url(a;page-break-before:always;b);color:red}\nOne\n\n{.page-break}\n***\n\n"
      + "{style=\"font-family:'a;b'\"}\nTwo\n" },
  { id: 'CC-8765', adapter: 'word',
    html: '<div><p>One</p></div><div class="WordSection2"><p style="page-break-before:always"></p><p>'
      + '<br style="page-break-before:always"></p></div><blockquote><p style="page-break-before:always">Two</p></blockquote>',
    source: ":::\nOne\n:::\n\n{.page-break}\n***\n\n{.page-break}\n***\n\n> {.page-break}\n> ***\n>\n> Two\n" },
]

describe('CSS page breaks of word processors', () => {
  it.each(ROWS)('$id with $adapter', ({ adapter, html, source, codes = [], rawHtml = false }) => {
    const result = importDocument(html, { from: 'html', adapter, rawHtml })
    expect(result.source).toBe(source)
    expect(result.diagnostics.map(entry => entry.code)).toEqual(codes)
  })

  it.each(['tiptap', 'prosemirror', 'ckeditor', 'tinymce'] as const)('%s keeps the declaration', adapter => {
    const result = importDocument('<p style="break-before:page">Two</p>', { from: 'html', adapter })
    expect(result.source).toBe('{style=break-before:page}\nTwo\n')
  })

  it('merges a break behind an element with the one of a dropped paragraph', () => {
    const html = '<p style="break-after:page">One</p><p><br style="page-break-before:always"></p><p>Two</p>'
    expect(importDocument(html, { from: 'html', adapter: 'word' }).source).toBe('One\n\n{.page-break}\n***\n\nTwo\n')
  })

  it('reads the flows of lists, descriptions and sections', () => {
    const html = '<dl><dt>t</dt><dd><p>a</p><p style="break-before:page">b</p></dd></dl>'
      + '<article><p>c</p><p style="break-before:page">d</p></article>'
    const { tree } = importDocument(html, { from: 'html', adapter: 'word' })
    expect(JSON.stringify(tree).match(/"thematic_break"/g)).toHaveLength(2)
  })

  it.each([
    ['<hr style="break-after:page"><p style="break-before:page">B</p>', '{.page-break}\n***\n\nB\n'],
    ['<p style="break-after:page">A</p><!-- c --><hr class="x" style="break-before:page"><p>B</p>',
      'A\n\n{.x .page-break}\n***\n\nB\n'],
    ['<hr style="break-before:auto">', '{style=break-before:auto}\n***\n'],
    ['<p class=MsoNormal>A</p><p style="mso-list:l0 level1 lfo1;break-before:page"></p>', 'A\n\n{.page-break}\n***\n'],
    ['<section role="heading"><p style="break-before:page">B</p></section>', '{role=heading}\n:::\n{.page-break}\n***\n\nB\n:::\n'],
    ['<p style="break-before:page!important;color:red !important">B</p>',
      '{.page-break}\n***\n\n{style="color:red !important"}\nB\n'],
  ])('imports %s', (html, source) => {
    expect(importDocument(html, { from: 'html', adapter: 'word' }).source).toBe(source)
  })

  it('is linear in spaces, nested empty elements and comments', () => {
    const cost = (size: number): number => {
      const spaces = `<p style="break-before:${' '.repeat(size * 100)}page">a</p>`
      const nested = `${'<div>'.repeat(100)}${'<!-- c -->'.repeat(size)}${'</div>'.repeat(100)}`
      const start = performance.now()
      for (let round = 0; round < 3; round++) importDocument(spaces + nested, { from: 'html', adapter: 'word' })
      return performance.now() - start
    }
    cost(500)
    expect(cost(4000)).toBeLessThan(40 * Math.max(cost(500), 5))
  })

  it.each([
    '<figure><img src="x" alt="x"><figcaption style="break-before:page">c</figcaption></figure>',
    '<details><summary style="break-before:page">s</summary><p>a</p></details>',
    '<div role="heading" aria-level="7"><span style="break-before:page">h</span></div>',
    '<table><caption><p style="break-before:page">c</p></caption><tr><td>a</td></tr></table>',
    '<p style="break-before:avoid">a</p>',
    '<table><tr><td>a</td><td><p><br style="page-break-before:always"></p></td></tr></table>',
  ])('reads %s as without the pass', html => {
    const read = (adapter: Adapter) => importDocument(html, { from: 'html', adapter }).source
    expect(read('word')).toBe(read('generic'))
  })
})
