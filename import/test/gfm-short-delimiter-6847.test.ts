import { expect, it } from 'vitest'
import { gfmTableRows } from '../src/gfm-table-labels.ts'
import { importDocument } from '../src/index.ts'

const gfm = (source: string) => importDocument(source, { from: 'gfm' })

it.each(['-', '--', '---', ':-', ':-:'])('keeps a cell behind an escaped backslash and pipe below the delimiter %j', (hyphens) => {
  const { source, diagnostics } = gfm(`| a |\n|${hyphens}|\n| c:\\\\dir\\\\|x |\n`)
  expect(source).toContain('c:\\dir\\|x |')
  expect(diagnostics.filter(({ channel }) => channel === 'render-loss')).toEqual([])
})

it('C2-M-082: reports a second language class', () => {
  const codes = (html: string) => importDocument(html, { from: 'html' }).diagnostics.map(({ code }) => code)
  expect(codes('<pre><code class="language-a language-b">x</code></pre>')).toEqual(['import-attribute-dropped'])
  expect(codes('<pre><code class="language-a">x</code></pre>')).toEqual([])
  expect(codes('<pre><code class="language-a language-a">x</code></pre>')).toEqual([])
})

it.each([
  ['a list marker', 'a\n- | -\n'],
  ['a line that is indented too far', 'a\n    |-|\n'],
  ['a lazy line behind a list item', '- a\n  b\n|-|\n'],
  ['a line below a setext heading', 'a\n---\n|-|\n'],
])('reads no delimiter row in %s', (_name, above) => {
  expect(gfm(`${above}foo\\\\|bar\n`).source).toContain('foo\\\\|bar')
})

it('keeps a link with a pipe below a list marker that looks like a delimiter row', () => {
  expect(gfm('[r\\|s]: /u\n\na\n- | -\n[r\\|s] x|y\n').source).toBe('a\n\n- \\| -\n  [r|s] x|y\n\n[r|s]: /u\n')
})

it.each([
  ['a list item', '- a\n  |-|\n  ', '- |= a |\n  | foo\\|bar |\n'],
  ['a nested list item', '- - - a\n      -|\n      ', '- - - |= a |\n      | foo\\|bar |\n'],
])('reads a short delimiter row in %s', (_name, above, source) => {
  expect(gfm(`${above}foo\\\\|bar\n`).source).toBe(source)
})

it('reads each of many delimiter rows once', () => {
  const input = Array.from({ length: 200 }, () => '|-|').join('\n')
  let found = 0
  gfmTableRows(input, new Set(), () => [], (rows) => {
    found = rows.length
    return false
  })
  expect(found).toBe(200)
})

it('takes a lone carriage return as a line ending in front of a table', () => {
  expect(gfm('p\r\ra\\\\|b\n|-|\nz\n').source).toBe('p\n\n|= a\\|b |\n| z |\n')
})

it('reads a table the same with each kind of line ending', () => {
  const lines = ['p', '', 'a\\\\|b', '|-|', '- | -', '> a\\\\|b', '> |-|', '[r\\|s]|z']
  const endings = [['\r', '\r', '\r'], ['\r\n', '\r', '\n'], ['\n', '\r', '\r\n']]
  const wrong = lines.flatMap(one => lines.flatMap(two => lines.flatMap(three => endings.flatMap(([a, b, c]) => {
    const source = `${one}${a}${two}${b}${three}${c}z\n\n[r\\|s]: /u\n`
    return gfm(source).source === gfm(source.replace(/\r\n?/gu, '\n')).source ? [] : [source]
  }))))
  expect(wrong).toEqual([])
})
