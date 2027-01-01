// carve#8760: six shapes of a supplied tree, and their sibling shapes.
import { expect, it } from 'vitest'
import { writeWithDiagnostics } from '../public/index.ts'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const emphasis = (...children: Inline[]): Inline => ({ type: 'emphasis', children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 1, children })
const div = (...title: Inline[]): Block => ({ type: 'div', title, children: [paragraph(text('a'))] })
const lines = (...content: Inline[][]): Block => ({ type: 'line_block', children: content.map((children) => ({ type: 'line', children })) })
const key = (value: string, lang?: string): Inline =>
  ({ type: 'abbreviation', namespace: 'abbr', key: value, ...(lang === undefined ? {} : { lang }) })

const z = paragraph(text('z'))
const NODE = 'structure-unspellable'
const FIELD = 'field-unspellable'

it.each<[string, Block[], string, string[]]>([
  ['a strong around an empty text', [paragraph(text('a'), strong(text('')), text('b'))], 'ab\n', [`${NODE} /0/children/1`]],
  ['an emphasis around two empty texts', [paragraph(text('a'), emphasis(text(''), text('')), text('b'))], 'ab\n', [`${NODE} /0/children/1`]],
  ['a strong around empty small caps', [paragraph(text('a'), strong(caps()), text('b'))], 'ab\n', [`${NODE} /0/children/1`]],
  ['an empty strong before a pair', [paragraph(text('a'), strong(text('')), { type: 'delete', children: [text('b')] })], 'a{-b-}\n', [`${NODE} /0/children/1`]],
  ['an empty emphasis with a language', [paragraph(strong(text('x')), { ...emphasis(text('')), lang: 'fr' })], '*x*\n', [`${NODE} /0/children/1`]],
  ['a heading of an empty pair with a language', [heading({ ...strong(), lang: 'fr' }), z], 'z\n', [`${NODE} /0`]],
  ['a heading of an empty pair in small caps', [heading(caps(strong(text('')))), z], 'z\n', [`${NODE} /0`]],
  ['a heading of an empty pair', [heading(strong(text(''))), z], 'z\n', [`${NODE} /0`]],
  ['an empty title', [div(text(''))], '::: ""\na\n:::\n', [`${NODE} /0/title/0`]],
  ['a title of a blank', [div(text(' '))], '::: " "\na\n:::\n', [`${FIELD} /0/title/0/value`]],
  ['a title without content', [div()], '::: ""\na\n:::\n', []],
  ['a heading that ends in a line feed', [heading(text('a\n')), z], '= a\n\nz\n', [`${FIELD} /0/children/0/value`]],
  ['a paragraph that ends in a line feed', [paragraph(text('a\n')), z], 'a\n\nz\n', [`${FIELD} /0/children/0/value`]],
  ['a term that ends in a line feed', [{ type: 'definition_list', children: [{ type: 'definition_term', children: [text('a\n')] },
    { type: 'definition_description', children: [z] }] }], ':: a\n: z\n', [`${FIELD} /0/children/0/children/0/value`]],
  ['a key with a braced strong', [paragraph(strong(key('x{*abc*}b*', 'fr')))], '{*x{*abc*}b*{:fr}*}\n', [`${NODE} /0/children/0/children/0`]],
  ['a key that ends in the mark', [paragraph(strong(key('xb*')))], '{*xb**}\n', [`${NODE} /0/children/0/children/0`]],
  ['a key with a braced emphasis', [paragraph(emphasis(key('x{/abc/}b/', 'fr')))], '{/x{/abc/}b/{:fr}/}\n', [`${NODE} /0/children/0/children/0`]],
  ['a key without the mark', [paragraph(strong(key('x', 'fr')))], '*x{:fr}*\n', [`${NODE} /0/children/0/children/0`]],
  ['a strong over two lines of a line block', [lines([strong(text('a\nb'))])], '::: |\n*a\nb*\n:::\n', [`${NODE} /0/children/0/children/0`]],
  ['two marks over two lines', [lines([emphasis(strong(text('a\nb')))])], '::: |\n/*a\nb*/\n:::\n',
    [`${NODE} /0/children/0/children/0`, `${NODE} /0/children/0/children/0/children/0`]],
  ['a text beside a mark over two lines', [lines([text('a\nb'), emphasis(text('c\nd'))], [text('e')])], '::: |\na\nb{/c\nd/}\ne\n:::\n',
    [`${FIELD} /0/children/0/children/0/value`, `${NODE} /0/children/0/children/1`]],
])('writes %s', (_, children, source, losses) => {
  const written = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children })
  expect(written.source).toBe(source)
  expect(written.diagnostics.map(({ code, path }) => `${code} ${path?.replace('/children', '')}`)).toEqual(losses)
})

it('reports no mark around an extension whose source stands for content with a line feed', () => {
  const name = 'carve.wiki'
  const content = { children: [text('a\nb')], fallback: [text('f')] }
  const wiki: ExtensionDefinition = { name, version: '1', props: {}, slots: {}, matcher: { form: 'inline', name: 'wiki' },
    transform: () => ({ type: 'inline_extension', name, version: '1', ...content }) }
  const use: Inline = { type: 'inline_extension', name, version: '1', ...content, source: { form: 'inline', name: 'wiki', body: 'x' } }
  const document: DocumentNode = { type: 'document', astVersion: '3.0', extensions: [{ name, version: '1', required: false, slots: [] }],
    children: [lines([strong(use)]), paragraph(text('a'), strong(text('')))] }
  const { source, diagnostics } = writeWithDiagnostics(document, { extensions: [wiki] })
  expect(source).toBe('::: |\n*:wiki[x]*\n:::\n\na\n')
  expect(diagnostics.map(({ path }) => path)).toEqual(['/children/1/children/1'])
})

it.each<[string, number, (size: number) => Block]>([
  ['line feeds inside a heading', 2000, (size) => heading(text(`a${'\n'.repeat(size)}b`))],
  ['crossed marks of a line block', 100, (size) => lines(...Array.from({ length: size }, () => [strong(text('a'), { type: 'soft_break' }, text('b'))]))],
  ['no-break spaces of a paragraph', 2000, (size) => paragraph(...Array.from({ length: size }, () =>
    [text('a'), { type: 'non_breaking_space' } as const]).flat())],
  ['split lines of a line block', 100, (size) => lines(...Array.from({ length: size }, () =>
    [text(`${'a\n'.repeat(30)}b`), emphasis(text('c')), { type: 'code', value: 'd' } as const]))],
])('C2-W-010: takes time in step with the %s', (_, size, block) => {
  const run = (count: number) => (): string => writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [block(count)] }).source
  expect(linearityExcess(run(size), run(size * 8), 8)).toBeLessThan(LINEARITY_LIMIT)
})
