import { describe, expect, it } from 'vitest'
import { details, tabs, tocPlacement } from '../public/extensions.ts'
import { type DocumentNode } from '../src/ast.ts'
import { parse, renderDiff, renderWithDiagnostics } from '../src/index.ts'

const NOTE = '\n\n[^1]: n\n'
const MARK = '<a id="fnref1" href="#fn1" role="doc-noteref"><sup>1</sup></a>'
const OLD_MARK = '<a href="#fn1" role="doc-noteref"><sup>1</sup></a>'
const INS = (html: string): string => `<ins class="carve-diff">${html}</ins>`
const DEL = (html: string): string => `<del class="carve-diff">${html}</del>`

describe('C2-H-088: the note marks of a changed link stand behind it', () => {
  const link = `<a href="/v">l ${INS('n ')}x</a>${MARK}`
  it.each([
    ['a paragraph', '[l x[^1]](/v)', '[l n x[^1]](/v)', `<p>${link}</p>`],
    ['a list item', '- [l x[^1]](/v)', '- [l n x[^1]](/v)', `<li>${link}</li>`],
    ['a quote', '> [l x[^1]](/v)', '> [l n x[^1]](/v)', `<blockquote><p>${link}</p></blockquote>`],
    ['a table cell', '|= H |\n| [l x[^1]](/v) |', '|= H |\n| [l n x[^1]](/v) |', `<td>${link}</td>`],
    ['emphasis around the link', '*[l x[^1]](/v)*', '*[l n x[^1]](/v)*', `<strong>${link}</strong>`],
    ['emphasis in the link', '[l *x[^1]*](/v)', '[l n *x[^1]*](/v)',
      `<a href="/v">l ${INS('n ')}<strong>x</strong></a>${MARK}`],
    ['a changed emphasis in the link', '[*l x[^1]*](/v)', '[*l n x[^1]*](/v)',
      `<a href="/v"><strong>l ${INS('n ')}x</strong></a>${MARK}`],
    ['an added note', '[l x](/v)', '[l x[^1]](/v)', `<a href="/v">l x</a>${INS(MARK)}`],
    ['a removed note', '[l x[^1]](/v)', '[l x](/v)', `<a href="/v">l x</a>${DEL(OLD_MARK)}`],
    ['two notes at the end of an emphasis', '[a *x[^1][^1]* t](/v)', '[b *x[^1][^1]* t](/v)',
      `<a href="/v">${DEL('a')}${INS('b')} <strong>x</strong> t</a>${MARK}${MARK.replace('fnref1', 'fnref1-2')}`],
    ['a superscript at the end of the link', '[a x{^2^}](/v)', '[b x{^2^}](/v)', `<a href="/v">${DEL('a')}${INS('b')} x<sup>2</sup></a>`],
  ])('%s', (_name, before, after, expected) => {
    expect(renderDiff(parse(before + NOTE), parse(after + NOTE))).toContain(expected)
  })

  it('writes one run of deletions before one of insertions', () => {
    const html = renderDiff(parse('[[^1] a](/v)\n\n[^1]: n\n'), parse('[x[^2][^1] a](/v)\n\n[^1]: n\n\n[^2]: m\n'))
    expect(html).toContain(`<a href="/v">${INS('x')} a</a>${DEL(OLD_MARK)}` +
      INS(`${MARK}<a id="fnref2" href="#fn2" role="doc-noteref"><sup>2</sup></a>`))
  })
})

describe('C2-H-081: a changed link writes no anchor in its text', () => {
  it.each([
    ['a changed inner link', '[a [b](/w)](/v)', '[a [c](/w)](/v)', `<a href="/v">a ${DEL('b')}${INS('c')}</a>`],
    ['an unchanged autolink', '[a <https://x.y> b](/v)', '[a <https://x.y> c](/v)',
      `<a href="/v">a https://x.y ${DEL('b')}${INS('c')}</a>`],
    ['an unresolved inner link', '[a [b][zz]](/v)', '[a [c][zz]](/v)', `<a href="/v">a ${DEL('[b][zz]')}${INS('[c][zz]')}</a>`],
  ])('%s', (_name, before, after, expected) => {
    expect(renderDiff(parse(before), parse(after))).toBe(`<p>${expected}</p>`)
  })
})

// The body of an inline footnote stands in the endnotes, so its place keeps the mark alone.
it.each([
  ['[x^[old]](/u)', '[x^[new]](/u)', `<p><a href="/u">x</a>${MARK}</p>`],
  ['x^[old]', 'x^[new]', `<p>x${MARK}</p>`],
])('a changed inline footnote keeps its mark: %s', (before, after, expected) => {
  expect(renderDiff(parse(before), parse(after))).toContain(expected)
})

it('C2-H-215: a snippet use that is a link keeps its carrier in the text of a changed link', () => {
  const [before, after] = ['old', 'new'].map((text) => parse(`{$v}: [${text}](/w)\n\n[A {{ $v }}](/x)\n`))
  expect(renderDiff(before!, after!, { roundtrip: true }))
    .toContain(`<a href="/x">A <span data-carve-snippet="1:inline:$v">${DEL('old')}${INS('new')}</span></a>`)
})

it('C2-H-080: the blocks of a long description stand behind the paragraph, not in the link', () => {
  const tree = (value: string): DocumentNode => ({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [
    { type: 'link', href: '/u', children: [{ type: 'text', value },
      { type: 'image', src: '/i.png', alt: 'A', longDescription: [{ type: 'paragraph', children: [{ type: 'text', value: '€€' }] }] }] }] }] })
  expect(renderDiff(tree('a'), tree('b')))
    .toBe(`<p><a href="/u">${DEL('a')}${INS('b')}<img src="/i.png" alt="A"></a></p>\n<p>€€</p>`)
})

it('C2-H-009: the language of a tab panel stands before its role', () => {
  const html = renderWithDiagnostics('{:en}\n:::: tabs\n{:fr}\n::: tab "Titre"\ncorps\n:::\n::::\n', tabs()).html
  expect(html).toContain('<div class="tab-panel" lang="fr" role="group" aria-label="Titre">')
})

it.each(['data-marker=x', 'onclick=x'])('C2-X-035: a dropped %s keeps the element around the fallback', (attribute) => {
  const extensions = [...tocPlacement().extensions, ...details().extensions]
  const { html, diagnostics } = renderWithDiagnostics(`:::: toc\n{${attribute}}\n::: details\nd\n:::\n::::\n\n= H\n`, { extensions })
  expect(html).toContain('<div class="toc">\n  <div>\n    <p>d</p>\n  </div>\n')
  expect(diagnostics.map(({ code }) => code).sort()).toEqual(
    [...attribute === 'onclick=x' ? [] : ['carrier-attribute-dropped'], 'extension-fallback-rendered'])
})
