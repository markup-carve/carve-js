// C2-W-006, C2-W-075, C2-W-098, C2-W-146: what the writer keeps where a node gives way, beside escapes of its neighbors.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { formatWithDiagnostics, lint, parse, wikiExtension, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const code = (value: string): Inline => ({ type: 'code', value })
const comment: Inline = { type: 'comment', form: 'braced', value: 'x' }
const strong: Inline = { type: 'strong', children: [] }
const legacy = (target: string): Inline => ({ type: 'inline_extension', name: 'wiki', children: [text(target)] })
const wiki = (fallback: Inline[], body?: string): Inline => ({ type: 'inline_extension', name: 'carve.wiki', version: '1', children: [],
  fallback, ...(body === undefined ? {} : { source: { form: 'inline', name: 'wiki', body } }) })
const lost = (at: number): string => `structure-unspellable /children/0/children/${at}`

function writeTree(document: DocumentNode, withWiki = false): [source: string, losses: string[]] {
  const { source, diagnostics } = writeWithDiagnostics(document, withWiki ? { extensions: [wikiExtension] } : {})
  return [source, diagnostics.map(({ code: name, path }) => `${name} ${path ?? ''}`)]
}

const write = (children: Inline[]) => writeTree({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
  extensions: [{ name: 'carve.wiki', version: '1', required: false, slots: [] }] })

function formatted(source: string): [source: string, losses: string[]] {
  const result = formatWithDiagnostics(source)
  return [result.source, result.diagnostics.map(({ code: name, path }) => `${name} ${path ?? ''}`)]
}

describe('a collapsed label beside a caret (carve#8515)', () => {
  it.each([
    ['^ ^[\\][^[ab]][] \\{#a}*x*\n', '\\^ ^[\\][^[ab]][] \\{#a}*x*\n'],
    ['^ ^[\\]*[^[ab]][]*\n', '\\^ ^[\\]*[^[ab]][]*\n'],
  ])('escapes the caret and keeps the label of %j', (source, expected) => {
    expect(formatted(source)).toEqual([expected, []])
    expect(writeTree(parse(source))).toEqual([expected, []])
    expect(lint(expected).map(({ code: name }) => name)).toEqual(['unresolved-reference-link'])
  })
})

it('keeps the arrow before a line that ends in a carriage return (carve#8516)', () => {
  expect(formatted('\\---->\na\r')).toEqual(['\\---->\na\r\n', ['field-unspellable /children/0/children/3/value']])
})

it('keeps the authored bytes of a restored block with a bare tag (carve#8521)', () => {
  for (const source of ['= <u> \\---->\n', 'x <u> \\----> y\n', 'x\\*y \\---->\n']) expect(formatted(source)).toEqual([source, []])
  expect(formatted('=  \\<u> \\---->\r')).toEqual(['= \\<u> \\---->\r\n', ['field-unspellable /children/0/children/2/value']])
})

it('escapes text for the place where an empty node was (carve#8556)', () => {
  expect(write([code('c'), strong, text('`')])).toEqual(['`c`\\`\n', [lost(1)]])
  expect(write([wiki([]), text(':'), wiki([text(':wiki[x]')])])).toEqual(['\\:\\:wiki[x]\n', [lost(0), lost(2)]])
})

describe('a source that reads otherwise at its place', () => {
  it('keeps the escaped pipe of a table cell', () => {
    const source = '| :wiki[a\\|b] |\n'
    expect(writeTree(parse(source, { extensions: [wikiExtension] }), true)).toEqual([source, []])
  })

  it('gives the fallback of a source with a note inside a note', () => {
    const document = parse('^[:wiki[Page]]\n', { extensions: [wikiExtension] })
    const [block] = parse(':wiki[Page^[abc]]\n', { extensions: [wikiExtension] }).children
    if (block?.type !== 'paragraph') throw new Error('expected a paragraph')
    document.children = [{ type: 'paragraph', children: [{ type: 'inline_footnote', children: block.children }] }]
    expect(writeTree(document, true)).toEqual(['^[Page]\n', ['structure-unspellable /children/0/children/0/children/0']])
  })

  it('gives the fallback of a source with a label that is not canonical', () => {
    expect(write([wiki([text('f')], '[a][ x ]')])).toEqual(['f\n', [lost(0)]])
  })

  it('gives the fallback of nine sources that a later code span breaks', () => {
    const children = Array.from({ length: 9 }, (_, at): Inline[] => [...(at > 0 ? [{ type: 'soft_break' } as const] : []),
      wiki([text('f')], '`a'), code('c')]).flat()
    expect(write(children)).toEqual(['f`c`\n'.repeat(9), Array.from({ length: 9 }, (_, at) => lost(at * 3))])
  })
})

describe('an extension behind a lost node', () => {
  it('reports one that no backslash keeps', () => {
    expect(write([text('AD'), comment, strong, legacy('a')])).toEqual(['AD{% x %}:wiki[a]\n', [lost(2), lost(3)]])
  })

  it('keeps one behind a colon with a backslash', () => {
    expect(write([text('AD:'), comment, strong, wiki([text('different')], 'a')])).toEqual(['AD\\:{% x %}:wiki[a]\n', [lost(2)]])
    expect(write([text(' A'), { type: 'symbol', name: 's' }, text(' A:'), legacy('b')])).toEqual([' A:s: A\\::wiki[b]\n',
      ['field-unspellable /children/0/children/0/value', lost(1)]])
  })
})
