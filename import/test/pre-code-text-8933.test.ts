import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { newCaseMismatches, removeCliBundle } from '../../scripts/corpus-new.mjs'
import { importDocument } from '../../public/import.ts'

interface Case { id: string, summary: string }

// The cases of carve#8933, newer than the pin; they leave the fixtures once the pin holds them.
const { cases } = JSON.parse(readFileSync(new URL('./fixtures/pre-code-text-8933.json', import.meta.url), 'utf8')) as { cases: Case[] }

afterAll(removeCliBundle)

function imported(html: string, rawHtml = false): { value: unknown, reports: string[] } {
  const { tree, diagnostics } = importDocument(html, { from: 'html', rawHtml })
  const [block] = tree.children
  return { value: block?.type === 'code_block' ? block.value : block?.type,
    reports: diagnostics.filter(({ channel }) => channel !== 'import-assessment').map(({ code, foreignType }) => `${code} ${foreignType}`) }
}

describe('C2-M-030: the text beside the code of a pre (carve#8933)', () => {
  it.each(cases.map((entry) => [entry.id, entry.summary, entry] as const))('%s, %s', (_id, _summary, entry) => {
    expect(newCaseMismatches(entry)).toEqual([])
  }, 60_000)

  it.each([
    ['keeps the whitespace around text between two code elements', '<pre><code>one</code> + <code>two</code></pre>', 'one  two\n',
      ['import-structure-repaired pre']],
    ['gives one report for several texts', '<pre>a<code>x</code>b<code>y</code><b>c</b></pre>', 'xy\n',
      ['import-structure-repaired pre']],
    ['drops a line break and whitespace before the first and behind the last code', '<pre> <br><code>x</code><br>\n </pre>', 'x\n', []],
    ['reads a code element at a depth as text beside another one', '<pre><code>x</code><span><code>y</code></span></pre>', 'x\n',
      ['import-structure-repaired pre']],
    ['counts no comment as text', '<pre><code>x</code><!-- c --></pre>', 'x\n', ['import-element-dropped #comment']],
    ['keeps an empty value', '<pre><code></code>\n</pre>', '', []],
  ])('%s', (_what, html, value, reports) => expect(imported(html)).toEqual({ value, reports }))

  it('reports the language of a later code element and its other attributes', () => {
    expect(imported('<pre><code class="language-a language-b">x</code><code id="i">y</code><code class="language-a">z</code></pre>'))
      .toEqual({ value: 'xyz\n', reports: ['import-attribute-dropped code', 'import-attribute-dropped code'] })
  })
})
