import { expect, it } from 'vitest'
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
