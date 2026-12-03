// Names every object inherits are ordinary labels, keys and element names (carve-js#6166).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDjot, readDjot } from '../src/djot-tree.ts'
import { importDocument, type ImportOptions } from '../src/index.ts'

const NAMES = ['__proto__', 'constructor', 'prototype', 'hasOwnProperty', 'toString', 'valueOf', '__defineGetter__']

/** A name of the same shape that no object inherits. */
const neutral = (name: string): string => name.replace(/[a-z](?=_*$)/u, 'q')

const INPUTS: Record<string, string[]> = {
  djot: ['n[^L]\n\n[^L]: x\n', '[^L]: x\n', '> n[^L]\n\n[^L]: a[^L] b[^m]\n\n[^m]: c\n\n  d\n', '![a[^L]](u)\n\n[^L]: x\n',
    '[L][]\n\n[L]: /u\n', '[t][L] ![t][L]\n\n{k=v}\n[L]: /u\n', '[t][r]{k=v}\n\n{a=1 L=v b=2}\n[r]: /u\n',
    '![t][r]{alt=q}\n\n{L=v}\n[r]: /u\n', '# L\n\n[L][] [x][L]\n', '# L\n\n# L\n\n[x](#L)\n', '# L\n\n[L][]\n\n[L]: /u\n',
    '{#L}\n# h\n\n[h][]\n', '{a=1 L="v w" b=2}\np\n', '{L=""}\n- a\n', '{L=v}\n{L=w}\n> q\n', '{L=v}\n[^n]: x\n\na[^n]\n',
    '{.L}\n| a |\n', '::: L\nx\n:::\n', '``` L\nx\n```\n', ':L:\n'],
  markdown: ['[L]\n\n[L]: /u "t"\n', '![t][L]\n\n[L]: /u\n', '# L\n\n[x](#L)\n', '``` L\nx\n```\n'],
  gfm: ['n[^L]\n\n[^L]: x\n', '[^L]: x\n', '| a[^L] |\n|---|\n| [L] |\n\n[L]: /u\n[^L]: q\n', '> [!L]\n> x\n', '# L\n\n# L\n\n[a](#L-1)\n'],
  bbcode: ['[L]x[/L]\n', '[quote=L]x[/quote]', '[code=L]x[/code]', '[url=L]x[/url]'],
  html: ['<L>x</L>', '<p L="v" id="L">x</p><a href="#L">y</a>', '<kbd L="v">x</kbd>', '<pre><code class="language-L">x</code></pre>',
    '<p>a<sup><a href="#fn1" id="fnref1" role="doc-noteref">1</a></sup></p><section role="doc-endnotes"><ol>' +
    '<li id="fn1" data-carve-footnote-label="L">x</li></ol></section>'],
}

function outcome(input: string, from: string, name: string): string {
  const { source, diagnostics } = importDocument(input.replaceAll('L', name), { from } as ImportOptions)
  const bare = name.replaceAll('_', '')
  // An underscore can be markup or an escape, so only the letters of the name are compared.
  return JSON.stringify([source, diagnostics]).replace(/[\\_]/gu, '').replace(new RegExp(bare, 'giu'), '@')
}

describe.each(NAMES)('the name %s', name => {
  it.each(Object.entries(INPUTS).flatMap(([from, inputs]) => inputs.map(input => [from, input] as const)))(
    'imports from %s as any other name: %j', (from, input) => {
      expect(outcome(input, from, name)).toBe(outcome(input, from, neutral(name)))
    })
})

describe('Djot import', () => {
  const source = (input: string): string => importDocument(input, { from: 'djot' }).source

  it('keeps a note labeled __proto__', () => {
    expect(source('n[^__proto__]\n\n[^__proto__]: x\n')).toBe('n[^__proto__]\n\n[^__proto__]: x\n')
  })

  it('resolves references and keeps attributes', () => {
    expect(source('{__proto__=v}\n[t][__proto__]\n\n[__proto__]: /u\n')).toBe('{__proto__=v}\n[t](/u)\n')
    expect(source('[t][r]{k=v}\n\n{constructor=w __proto__=x}\n[r]: /u\n')).toBe('[t](/u){constructor=w __proto__=x k=v}\n')
  })

  it('builds the tree of `parseDjot` for other names', () => {
    const fixtures = join(import.meta.dirname, '../fixtures')
    const texts = readdirSync(fixtures).filter(name => name.endsWith('.test')).map(name => readFileSync(join(fixtures, name), 'utf8'))
    expect(texts.length).toBeGreaterThan(10)
    for (const text of texts) expect(JSON.stringify(readDjot(text))).toBe(JSON.stringify(parseDjot(text)))
  })
})
