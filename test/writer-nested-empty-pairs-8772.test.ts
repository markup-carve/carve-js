// carve#8772: a pair around a pair without content has no content either, and a pair that is left out takes its attributes with it.
import { expect, it } from 'vitest'
import { writeWithDiagnostics } from '../public/index.ts'
import type { Block, Inline } from '../src/ast.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const emphasis = (...children: Inline[]): Inline => ({ type: 'emphasis', children })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 1, children })
const quote = (...caption: Inline[]): Block =>
  ({ type: 'block_quote', children: [paragraph(text('q'))], caption: { type: 'caption', children: [{ type: 'paragraph', children: caption }] } })

const [a, b, x] = [text('a'), text('b'), text('x')]
const empty = emphasis(text(''))
const french = { ...empty, lang: 'fr' } as Inline

it.each<[string, Block, string, string[]]>([
  ['a pair around a pair with one empty text', paragraph(a, strong(empty), b), 'ab\n', ['/1']],
  ['a pair around a pair without children', paragraph(a, strong(emphasis()), b), 'ab\n', ['/1']],
  ['nothing else in the paragraph', paragraph(strong(empty)), '\n', ['/0']],
  ['three pairs', paragraph(a, { type: 'insert', children: [strong(empty)] }, b), 'ab\n', ['/1']],
  ['two empty pairs in a pair', paragraph(a, strong(empty, emphasis()), b), 'ab\n', ['/1']],
  ['small caps between the pairs', paragraph(a, strong(caps(empty)), b), 'ab\n', ['/1']],
  ['a language at the outer pair', paragraph(a, { ...strong(empty), lang: 'fr' } as Inline, b), 'ab\n', ['/1']],
  ['a language at the inner pair', paragraph(a, strong(french), b), 'ab\n', ['/1']],
  ['a pair with other content', paragraph(strong(x, strong(empty))), '*x*\n', ['/0/children/1']],
  ['the attributes of an empty pair behind a text', paragraph(strong(x, french)), '*x*\n', ['/0/children/1']],
  ['the attributes of an empty pair behind a pair', paragraph(strong(x), french), '*x*\n', ['/1']],
  ['a pair beside a word behind an empty pair with a language', paragraph(strong(x), french, b), '{*x*}b\n', ['/1']],
  ['a heading', heading(a, strong(empty)), '= a\n', ['/1']],
])('leaves out %s', (_, block, source, losses) => {
  const written = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [block] })
  expect(written.source).toBe(source)
  expect(written.diagnostics.map(({ code, path }) => `${code} ${path}`))
    .toEqual(losses.map((at) => `structure-unspellable /children/0/children${at}`))
})

it('writes no caption line for a pair around an empty pair', () => {
  const written = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [quote(strong(empty))] })
  expect(written.source).toBe('> q\n')
  expect(written.diagnostics.map(({ path }) => path)).toEqual(['/children/0/caption', '/children/0/caption/children/0/children/0'])
})

it.each<[string, (many: Inline[]) => Inline]>([
  ['before a text of a pair', (many) => strong(...many, x)],
  ['alone in a pair', (many) => strong(...many)],
])('C2-W-010: takes time in step with the empty pairs %s', (_, build) => {
  const run = (count: number) => (): string => writeWithDiagnostics({ type: 'document', astVersion: '3.0',
    children: [paragraph(build(Array.from({ length: count }, () => emphasis(text('')))))] }).source
  expect(linearityExcess(run(1000), run(8000), 8)).toBeLessThan(LINEARITY_LIMIT)
})
