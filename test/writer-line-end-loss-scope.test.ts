import { expect, test } from 'vitest'
import { formatWithDiagnostics, writeWithDiagnostics } from '../src/index.ts'
import type { DocumentNode, InlineExtensionNode, Inline } from '../src/ast.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const space: Inline = { type: 'non_breaking_space' }
const documentOf = (...children: Inline[][]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: children.map((inlines) => ({ type: 'paragraph', children: inlines })),
})
const written = (document: DocumentNode): string[] => {
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, ...diagnostics.map((entry) => entry.path ?? '')]
}

test('C2-W-117: a bracket form of a pending note keeps the escape of a block marker', () => {
  const { source } = formatWithDiagnostics('\\- ^[\\][\\]][][^][]![x\r\r\ny](u)')
  expect(source.startsWith('\\- ^[')).toBe(true)
})

test('C2-W-022: an include reports no line end of its expansion', () => {
  const document = documentOf()
  document.children.push({ type: 'include', path: 'a.crv', file: 'a.crv', children: documentOf([text('a'), space]).children })
  expect(written(document)).toEqual(['{{ a.crv }}\n'])
})

test('C2-W-022: a slot with a fixed element is not written in place', () => {
  const inner = [text('a'), space, text('b')]
  Object.defineProperty(inner, 0, { configurable: false })
  expect(written(documentOf(inner))).toEqual(['a\\ b\n'])
  const atEnd = [text('a'), space]
  Object.defineProperty(atEnd, 1, { writable: false })
  expect(written(documentOf(atEnd))).toEqual(['a\u00a0\n', '/children/0/children/1'])
  expect([inner.length, atEnd.length]).toEqual([3, 2])
  const alone = [space]
  Object.defineProperty(alone, 'length', { writable: false })
  expect(written(documentOf(alone))[0]).toBe('\u00a0\n')
})

test('C2-W-022: a slot that is used twice keeps the space that ends no line', () => {
  const shared = [text('x'), space]
  expect(written(documentOf(shared, [{ type: 'strong', children: shared }])))
    .toEqual(['x\u00a0\n\n{*x\\ *}\n', '/children/0/children/1'])
})

test('C2-W-022: only written slots report a line end', () => {
  const caption = formatWithDiagnostics('{{ a.js @code:js }}\n^ x\\ \r')
  expect(caption.diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable', 'field-unspellable'])
  const image: Inline = { type: 'image', src: 'u', alt: 'a',
    longDescription: [{ type: 'paragraph', children: [text('b'), space] }] }
  expect(written(documentOf([image])).filter((path) => path.includes('longDescription/'))).toEqual([])
})

test('C2-A-040: a text with an inherited type joins the space of a line end', () => {
  const inherited = Object.assign(Object.create({ type: 'text' }) as Inline, { value: 'a' })
  expect(written(documentOf([inherited, space]))).toEqual(['a\u00a0\n', '/children/0/children/1'])
})

test('C2-I-087: a bare hard break in a caption is no label content', () => {
  const { source } = formatWithDiagnostics('::: \\\n![x](y)\n^ ^[a\\][^\n  ](u)\n:::\n')
  expect(source).toContain('^ ^[a\\][')
})

test('C2-W-116: an extension reports the texts of the form that is written', () => {
  const extension = (body: string): InlineExtensionNode => ({
    type: 'inline_extension', name: 'ex.e', version: '1', children: [], fallback: [text('x\ny'), space],
    source: { form: 'inline', name: 'e', body },
  })
  const of = (body: string): DocumentNode => ({
    ...documentOf([extension(body)], [{ type: 'small_caps', children: [text('a')] }]),
    extensions: [{ name: 'ex.e', version: '1', required: false, slots: [] }],
  })
  expect(written(of('a'))).toEqual([':e[a]\n\na\n', '/children/1/children/0'])
  expect(written(of('a]'))).toEqual(['x\ny\u00a0\n\na\n', '/children/0/children/0', '/children/0/children/0/fallback/0/value',
    '/children/0/children/0/fallback/1', '/children/1/children/0'])
})

test('C2-W-117: a line comment takes in what follows it up to the next line end written', () => {
  const strong: Inline = { type: 'strong', children: [text('x')] }
  const of = (value: string): DocumentNode => documentOf([text('a'), { type: 'comment', form: 'line', value }, strong, text(' y')])
  expect(written(of('c\n'))).toEqual(['a %% c *x* y\n', '/children/0/children/1/value', '/children/0/children/2',
    '/children/0/children/2/children/0/value', '/children/0/children/3/value'])
  expect(written(of('c'))).toContain('/children/0/children/3/value')
  const citation: Inline = { type: 'citation_group', raw: 'b\n', children: [] }
  const beside = documentOf([text('a'), { type: 'comment', form: 'line', value: 'c' }, citation, text('y')])
  expect(written(beside)[0]).toBe('a %% cb\ny\n')
  expect(written(beside)).not.toContain('/children/0/children/3/value')
  const unwritten: Inline = { type: 'inline_extension', name: 'ex.e', version: '1', children: [citation], fallback: [text('f')] }
  const behind = documentOf([text('a'), { type: 'comment', form: 'line', value: 'c' }, unwritten, text('y')])
  behind.extensions = [{ name: 'ex.e', version: '1', required: false, slots: [] }]
  expect(written(behind)[0]).toBe('a %% cfy\n')
  expect(written(behind)).toContain('/children/0/children/3/value')
  const body: Inline = { ...unwritten, children: [], source: { form: 'inline', name: 'e', body: 'x\nz' } }
  behind.children = documentOf([text('a'), { type: 'comment', form: 'line', value: 'c' }, body, strong, text(' y')]).children
  // C2-X-023: a source that the comment takes does not read back, so the fallback stands in its place.
  expect(written(behind)).toEqual(['a %% cf{*x*} y\n', '/children/0/children/1/value', '/children/0/children/2',
    '/children/0/children/2/fallback/0/value', '/children/0/children/3', '/children/0/children/3/children/0/value', '/children/0/children/4/value'])
})

test('C2-W-003: a break or space node that is used twice is read at each place', () => {
  const again = documentOf([text('a'), space, text('b'), space])
  expect(written(again)).toEqual(['a\\ b\u00a0\n', '/children/0/children/3'])
  const hard: Inline = { type: 'hard_break' }
  const shared = documentOf([text('^[a]'), { type: 'link', href: 'u', children: [text('^'), hard] }])
  shared.children.unshift({ type: 'div', attrs: { classes: ['hardbreaks'] },
    children: [{ type: 'paragraph', children: [text('a'), hard, text('b')] }] })
  const { source } = writeWithDiagnostics(shared)
  expect(formatWithDiagnostics(source).source).toBe(source)
})
