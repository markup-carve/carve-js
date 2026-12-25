// carve-js#6857: a snippet use behind a page break stays where an unread carrier has its ordinal (C2-M-124, C2-H-186).
import { describe, expect, it } from 'vitest'
import { importDocument, type ImportOptions } from '../src/index.ts'

const USE = '<span data-carve-snippet="1:inline:$a">c</span>'
const BLOCK = '<p data-carve-snippet="1:block:$b" style="break-before:page"></p>'
const BREAK = '\n\n{.page-break}\n***\n'

const source = (html: string, options: Partial<ImportOptions>): string =>
  importDocument(html, { from: 'html', adapter: 'word', ...options }).source

const UNREAD: Array<[string, string, string]> = [
  ['a pre in a table cell', `<table><tr><td><pre>${USE}x</pre></td></tr></table>`, '| cx |'],
  ['a note reference', `<p>a<a role="doc-noteref" href="#fn1">${USE}</a></p>`, 'a[^1]'],
  ['a cross-reference', `<p>a<a data-carve-xref="y" href="#y">${USE}</a></p>`, 'a</#y>'],
  ['a critic comment', `<p>a<span class="critic-comment">${USE}</span></p>`, 'a{#c#}'],
  ['a list', `<ul>${USE}<li>a</li></ul>`, '- a'],
  ['a definition list', `<dl>${USE}<dt>a</dt><dd>b</dd></dl>`, ':: a\n: b'],
  ['inline content', '<h2>q<p data-carve-snippet="1:block:$a"></p></h2>', '== q'],
  ['a dropped template', `<p>q</p><template>${USE}</template>`, 'q'],
]

describe('a carrier the importer does not read', () => {
  it.each(UNREAD)('takes no ordinal in %s', (_, first, expected) => {
    for (const adapter of ['word', 'google-docs'] as const) {
      expect(source(first + BLOCK, { adapter })).toBe(`${expected}${BREAK}\n{{ $b }}\n`)
    }
  })

  it('takes no ordinal in a Word list marker', () => {
    const item = `<p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">1.${USE}</span>a</p>`
    expect(source(item + BLOCK, {})).toBe(`. a${BREAK}\n{{ $b }}\n`)
  })

  it('is judged with the options of the import', () => {
    const table = `<table><tr><td><p>q</p><pre>${USE}x</pre></td></tr></table>`
    const list = '::: list-table\n- - q\n\n    ```\n    cx\n    ```\n:::'
    expect(source(table + BLOCK, { listTable: true })).toBe(`${list}${BREAK}\n{{ $b }}\n`)
  })
})

it('keeps a second copy of a read ordinal unread', () => {
  const empty = USE.replace('>c<', '><')
  const second = `<p>${empty}<br style="break-before:page"></p>`
  expect(source(`<a href="x"><pre>${empty}</pre></a>${second}`, {})).toBe(`[[{{ $a }}]{}](x)${BREAK}`)
  expect(source(`<p>${empty}</p>${second}`, {})).toBe(`{{ $a }}${BREAK}`)
})

it('reports nothing twice for the trial import', () => {
  const html = `<ul>${USE}<li>a</li></ul>${BLOCK}`
  const { diagnostics } = importDocument(html, { from: 'html', adapter: 'word' })
  expect(diagnostics.map(({ code }) => code)).toEqual(['import-structure-repaired'])
})

it('does not count the nodes of the trial import', () => {
  const html = '<p data-carve-snippet="1:block:$g"></p><div class="line-block" data-carve-line-block><p><strong>'
    + '<span class="x" data-carve-snippet="1:inline:$g"></span><br style="break-before:page"><span class="y"></span></strong></p></div>'
  expect(source(html, { maxNodes: 7 })).toBe(`{{ $g }}${BREAK}`)
})
