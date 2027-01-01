// C2-W-011, C2-W-022, C2-W-117, C2-W-124: each loss at the node or field that did not read back (carve#8565, carve#8566,
// carve#8621).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline, LineNode, TextNode } from '../src/ast.ts'
import { formatWithDiagnostics, writeWithDiagnostics } from '../src/index.ts'
import { usedExtensions } from './support/tree.ts'

const text = (value: string, fields: Partial<TextNode> = {}): Inline => ({ type: 'text', value, ...fields })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const comment = (value: string): Inline => ({ type: 'comment', form: 'line', value })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const soft: Inline = { type: 'soft_break' }
const own = { data: { 'x.y': 1 } }

function write(children: Block[], fields: Partial<DocumentNode> = {}): [source: string, losses: string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children, extensions: usedExtensions(
    ['x.y', 'a.b', 'carve.annotation'].map((name) => ({ name, version: '1', required: false, slots: [] })), children, fields), ...fields }
  const before = structuredClone(document)
  const { source, diagnostics } = writeWithDiagnostics(document)
  expect(document).toEqual(before)
  return [source, diagnostics.map(({ code, path }) => `${code[0]} ${path}`)]
}

describe('the fields of the document node (carve#8565)', () => {
  it.each<[Partial<DocumentNode>, string[]]>([
    [own, ['f /extensions', 'f /data/x.y']],
    [{ data: { 'x.y': 1, 'a.b': { q: 2 } } }, ['f /extensions', 'f /data/a.b', 'f /data/x.y']],
    [{ metadata: { date: '2026-01-01' } }, ['f /metadata/date']],
    [{ metadata: { title: [{ type: 'text', value: 'm' }] } }, ['f /metadata/title']],
    [{ ...own, lang: 'de', metadata: { keywords: ['k'] } }, ['f /extensions', 'f /metadata/keywords', 'f /lang', 'f /data/x.y']],
    [{ data: { 'carve.annotation': { ids: ['z'] } } }, []],
  ])('are reported for %j', (fields, losses) => {
    expect(write([paragraph(text('a'))], fields)).toEqual(['a\n', losses])
  })
})

describe('data of a text beside another text (carve#8565)', () => {
  it('is reported at the text', () => {
    expect(write([paragraph(text('a'), text('b', own))])).toEqual(['ab\n', ['f /children/0/children/1/data']])
    expect(write([paragraph(text('*a', own), text('b*', own))])).toEqual(['\\*ab*\n',
      ['f /children/0/children/0/data', 'f /children/0/children/1/data']])
    expect(write([paragraph(strong(text('a'), text('b', own)))])).toEqual(['*ab*\n', ['f /children/0/children/0/children/1/data']])
    expect(write([paragraph(text('a'), text('b', { ...own, lang: 'de' }))])).toEqual(['ab\n',
      ['f /children/0/children/1/lang', 'f /children/0/children/1/data']])
    expect(write([paragraph(text('a'), text('b', { metadata: {} }))])).toEqual(['ab\n', ['f /children/0/children/1/metadata']])
  })

  it('is no loss in a standard namespace', () => {
    expect(write([paragraph(text('a'), text('b', { data: { 'carve.annotation': { ids: ['z'] } } }))])).toEqual(['ab\n', []])
  })
})

it('ends the source with one line ending where the last paragraph loses its content (carve#8566)', () => {
  expect(write([paragraph(text('d')), paragraph(strong())])).toEqual(['d\n', ['s /children/1/children/0']])
  expect(write([paragraph(text('d')), paragraph(strong()), paragraph(strong())]))
    .toEqual(['d\n', ['s /children/1/children/0', 's /children/2/children/0']])
  expect(write([paragraph(text('d')), paragraph(text(''))])).toEqual(['d\n', ['s /children/1/children/0']])
  expect(write([paragraph(text('x'), soft)])).toEqual(['x\n', ['s /children/0/children/1']])
})

describe('a soft break inside a line of a line block (carve#8621)', () => {
  const line = (...children: Inline[]): [string, string[]] => {
    const [source, losses] = write([{ type: 'line_block', children: [{ type: 'line', children }] }])
    return [source, losses.map((entry) => entry.replace('/children/0/children/0/', ''))]
  }

  it('is lost itself, not the text behind it', () => {
    expect(line(text('a'), soft, text('z'))).toEqual(['::: |\na\nz\n:::\n', ['s children/1']])
    expect(line(text('a'), soft, text('b'), soft, text('c'))).toEqual(['::: |\na\nb\nc\n:::\n', ['s children/1', 's children/3']])
    expect(line(soft, text('z'))).toEqual(['::: |\n\nz\n:::\n', ['s children/0']])
    expect(line(text('a'), soft, strong(text('z')))).toEqual(['::: |\na\n*z*\n:::\n', ['s children/1']])
    expect(line(text('a'), { type: 'hard_break' }, text('z'))).toEqual(['::: |\na\nz\n:::\n', ['s children/1']])
  })

  it('is lost inside small caps and ruby', () => {
    expect(line(text('a'), caps(soft), text('z'))).toEqual(['::: |\na\nz\n:::\n', ['s children/1', 's children/1/children/0']])
    expect(line(text('a\r\nb'), text(' c '), caps(soft), text('z'))).toEqual(['::: |\na\r\nb c\nz\n:::\n',
      ['f children/0/value', 's children/2', 's children/2/children/0']])
    expect(line(caps(caps(text('b'), soft, text('c')), text('d')), text('z'))).toEqual(['::: |\nb\ncdz\n:::\n',
      ['s children/0', 's children/0/children/0', 's children/0/children/0/children/1']])
    expect(line({ type: 'ruby', pairs: [{ type: 'ruby_pair', base: [text('b'), soft, text('c')], annotation: [text('y')] }] }, text('z')))
      .toEqual(['::: |\nb\nc(y)z\n:::\n', ['s children/0', 's children/0/pairs/0/base/1']])
  })

  it('is lost beside a pair that does not read back over two lines', () => {
    expect(line(text('a'), strong(text('b'), soft, text('c')), text('z')))
      .toEqual(['::: |\na{*b\nc*}z\n:::\n', ['s children/1', 's children/1/children/1']])
  })

  it('is lost with the blank before it in small caps', () => {
    expect(line(caps(text('x '), soft, text('z')))).toEqual(['::: |\nx\nz\n:::\n', ['s children/0', 's children/0/children/1']])
    expect(line(caps(text('x'), { type: 'non_breaking_space' }, soft, text('z')))).toEqual(['::: |\nx\u00a0\nz\n:::\n',
      ['s children/0', 's children/0/children/1', 's children/0/children/2']])
  })

  it('leaves the text behind a pair over two lines escaped', () => {
    expect(line(text('x'), soft, strong(text('b'), soft, text('c')), text('[a](u)'))).toEqual(['::: |\nx\n*b\nc*\\[a](u)\n:::\n',
      ['s children/1', 's children/2', 's children/2/children/1']])
  })

  it('leaves a hard break that keeps its backslash', () => {
    const source = '> ::: |\n> a\\\n%% x\n> :::\n'
    expect(formatWithDiagnostics(source)).toMatchObject({ source, diagnostics: [] })
    expect(line(text('x'), { type: 'non_breaking_space' }, { type: 'hard_break' }, text('z'))[0]).toBe('::: |\nx\\ \\\nz\n:::\n')
  })

  it('does not split a line block whose text stands in a caption', () => {
    const lines: Block = { type: 'line_block', children: [{ type: 'line', children: [text('x'), { type: 'hard_break' }, text('z')] }] }
    const [source] = write([{ type: 'paragraph', role: 'image', children: [{ type: 'image', src: 'u', alt: 'a' }],
      caption: { type: 'caption', children: [lines] } }])
    expect(source).toBe('![a](u)\n^ x\\\n  z\n')
  })

  it('leaves the lists of the tree as they were', () => {
    const make = (): LineNode[] => [{ type: 'line', children: [text('a'), soft, text('z')] }, { type: 'line', children: [text('b')] }]
    const element = make()
    Object.defineProperty(element, 0, { configurable: false })
    const length = make()
    Object.defineProperty(length, 'length', { writable: false })
    for (const lines of [make(), element, length]) {
      expect(write([{ type: 'line_block', children: lines }])).toEqual(['::: |\na\nz\nb\n:::\n', ['s /children/0/children/0/children/1']])
      expect(lines).toEqual(make())
    }
  })

  it('leaves a comment before it out (carve#8731)', () => {
    expect(line(text('a'), comment('n'), soft, text('z'))).toEqual(['::: |\na\nz\n:::\n', ['s children/1', 's children/2']])
  })
})
