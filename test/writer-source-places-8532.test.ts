// C2-X-023, C2-X-049, C2-W-006: an inline source form that does not read back at its place gives way to the fallback.
import { describe, expect, it } from 'vitest'
import { nodeAt } from '../src/ast.ts'
import type { CaptionNode, DocumentNode, IncludeNode, Inline } from '../src/ast.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { parseWithLayout, type WriteOptions, writeWithDiagnostics } from '../src/index.ts'

const NAME = 'carve.wiki'
const WIKI: ExtensionDefinition = { name: NAME, version: '1', props: {}, slots: {}, matcher: { form: 'inline', name: 'wiki' },
  transform: () => ({ type: 'inline_extension', name: NAME, version: '1', children: [], fallback: [{ type: 'text', value: 'f' }] }) }

const text = (value: string): Inline => ({ type: 'text', value })
const wiki = (fallback: Inline[] = [text('f')], body = 'a'): Inline => ({ type: 'inline_extension', name: NAME, version: '1',
  children: [], fallback, source: { form: 'inline', name: 'wiki', body } })
const lost = (path: string): string => `structure-unspellable ${path}`
const child = (at: number): string => lost(`/children/0/children/${at}`)

function writtenBlocks(children: DocumentNode['children'], options: WriteOptions = {}): [source: string, losses: string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children,
    extensions: [{ name: NAME, version: '1', required: false, slots: [] }] }
  const { source, diagnostics } = writeWithDiagnostics(document, options)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)]
}

const written = (children: Inline[], options?: WriteOptions) => writtenBlocks([{ type: 'paragraph', children }], options)

describe.each<[string, WriteOptions]>([['without the matcher', {}], ['with the matcher', { extensions: [WIKI] }]])('%s', (_, options) => {
  it.each<[string, Inline[], string, string[]]>([
    ['a letter', [text('A'), wiki(), text('B')], 'AfB', [child(1)]],
    ['a letter outside the BMP', [text('𝐀'), wiki()], '𝐀f', [child(1)]],
    ['a number', [text('1'), wiki()], '1f', [child(1)]],
    ['a tag', [{ type: 'tag', name: 't' }, wiki()], '#tf', ['field-unspellable /children/0/children/0/name', child(1)]],
    ['a symbol', [{ type: 'symbol', name: 's' }, wiki()], ':s:f', [child(1)]],
    ['a letter and a braced comment', [text('A'), { type: 'comment', form: 'braced', value: 'c' }, wiki()], 'A{% c %}f', [child(2)]],
    ['a fallback that ends in a letter', [text('A'), wiki(), wiki(), wiki()], 'Afff', [child(1), child(2), child(3)]],
    ['small caps that end in a letter', [{ type: 'small_caps', children: [text('A')] }, wiki()], 'Af', [child(0), child(1)]],
  ])('writes the fallback behind %s', (_name, children, source, losses) => {
    const [out, found] = written(children, options)
    expect(out).toBe(`${source}\n`)
    expect(found).toEqual(losses)
  })

  it.each<[string, Inline[], string]>([
    ['at the start', [wiki()], ':wiki[a]'],
    ['behind a space', [text('A '), wiki(), text('B')], 'A :wiki[a]B'],
    ['behind a colon', [text('A:'), wiki()], 'A\\::wiki[a]'],
    ['behind an underscore', [text('_'), wiki()], '_:wiki[a]'],
    ['behind strong text', [{ type: 'strong', children: [text('q')] }, wiki()], '*q*:wiki[a]'],
    ['behind a symbol with attributes', [{ type: 'symbol', name: 's', attrs: { classes: ['k'] } }, wiki()], ':s:{.k}:wiki[a]'],
    ['behind another source', [wiki(), wiki()], ':wiki[a]:wiki[a]'],
  ])('keeps the source %s', (_name, children, source) => {
    expect(written(children, options)).toEqual([`${source}\n`, []])
  })

  it('writes the fallback of a body that is not canonical, and keeps the source behind it (carve-js#6746)', () => {
    expect(written([wiki([text('a')], 'a]b')], options)).toEqual(['a\n', [child(0)]])
    expect(written([wiki([text('z')], '\\!')], options)).toEqual(['z\n', [child(0)]])
    expect(written([wiki([], 'a]b'), wiki()], options)).toEqual([':wiki[a]\n', [child(0)]])
  })

  it('escapes the fallback and braces its pairs as content of the place', () => {
    expect(written([wiki([text('*x*')], '\\*x\\*')], options)).toEqual(['\\*x*\n', [child(0)]])
    expect(written([text('A'), wiki([{ type: 'strong', children: [text('x')] }]), text('B')], options))
      .toEqual(['A{*x*}B\n', [child(1)]])
  })

  it('reports only the extension where its fallback is empty and nothing else stands beside it', () => {
    expect(written([wiki([], 'a]b')], options)).toEqual(['\n', [child(0)]])
    expect(written([{ ...wiki([], 'a]b'), attrs: { classes: ['k'] }, lang: 'de' } as Inline], options)).toEqual(['\n', [child(0)]])
    expect(written([wiki([], 'a]b'), wiki([], '\\!')], options)).toEqual(['\n', [child(0), child(1)]])
  })

  it('reports each loss at its place in the supplied tree', () => {
    const caps: Inline = { type: 'small_caps', children: [text('c')] }
    expect(written([text('A'), wiki([text('f'), caps]), text(' '), caps], options))
      .toEqual(['Afc c\n', [child(1), lost('/children/0/children/1/fallback/1'), child(3)]])
    expect(writtenBlocks([
      { type: 'block_quote', children: [{ type: 'paragraph', children: [text('A'), wiki()] }] },
      { type: 'heading', level: 1, children: [{ type: 'link', href: 'u', children: [text('A'), wiki()] }] },
    ], options)).toEqual(['> Af\n\n= [Af](u)\n', [lost('/children/0/children/0/children/1'), lost('/children/1/children/0/children/1')]])
  })
})

it('reports no source in a slot that is not written', () => {
  const inner = [text('A'), wiki()]
  expect(written([{ type: 'image', src: 'x', alt: 'q', longDescription: [{ type: 'paragraph', children: inner }] }]))
    .toEqual(['![q](x)\n', ['field-unspellable /children/0', 'field-unspellable /children/0/children/0/longDescription']])
  expect(written([{ type: 'citation_group', raw: '[@r]', children: [{ type: 'citation', key: 'r', namespace: 'citation', prefix: inner }] }]))
    .toEqual(['[@r]\n', [child(0)]])
})

it('takes the fallback in every caption of the code includes in one quote', () => {
  const caption: CaptionNode = { type: 'caption', children: [] }
  const include = (): IncludeNode => ({ type: 'include', path: 'a.js', options: { code: 'js' },
    caption: { ...caption, children: [{ type: 'paragraph', children: [text('A'), wiki()] }] } })
  const [source] = writtenBlocks([{ type: 'block_quote', children: Array.from({ length: 10 }, include) }])
  expect(source.match(/Af$/gm)).toHaveLength(10)
  expect(source).not.toContain(':wiki')
})

it('takes the fallback behind a fallback that gives no text', () => {
  const children = [text('A'), wiki([{ type: 'strong', children: [] }]), wiki([text('f')], 'b'), wiki([text('f')], 'c')]
  expect(written(children)).toEqual(['Aff\n', [child(1), lost('/children/0/children/1/fallback/0'), child(2), child(3)]])
})

it('takes the fallback behind an empty pair, beside an equal source that reads back', () => {
  const children = [text('A'), wiki([{ type: 'strong', children: [] }]), wiki(), text(' '), wiki()]
  expect(written(children)).toEqual(['Af :wiki[a]\n', [child(1), lost('/children/0/children/1/fallback/0'), child(2)]])
})

it('keeps a source that reads back behind a lost space', () => {
  const [source] = written([text(' '), wiki(), { type: 'hard_break' }, text('b')])
  expect(source).toBe(' :wiki[a]\\\nb\n')
})

it('takes the fallback behind the text before a ruby in every paragraph of one quote', () => {
  const [source] = writtenBlocks([{ type: 'block_quote', children: Array.from({ length: 10 }, () => ({ type: 'paragraph' as const,
    children: [text('A'), { type: 'ruby' as const, pairs: [{ type: 'ruby_pair' as const, base: [wiki()], annotation: [text('n')] }] }] })) }])
  expect(source.match(/Af\(n\)$/gm)).toHaveLength(10)
})

it('reads the title of a code block as text', () => {
  const extension: Inline = { ...wiki(), children: [text('t')] } as Inline
  const [source] = writtenBlocks([{ type: 'code_block', syntax: 'js', value: 'x\n', title: [text('A'), extension] }])
  expect(source).toBe('```js "At"\nx\n```\n')
})

it('replaces an extension in a list larger than a call can spread', () => {
  const [source] = written([...Array.from({ length: 140_000 }, () => text('a ')), text('A'), wiki()], { check: false })
  expect(source.endsWith('Af\n')).toBe(true)
})

it('leaves the supplied tree as it was', () => {
  const children = [text('A'), wiki()]
  const before = structuredClone(children)
  written(children)
  expect(children).toEqual(before)
})

it('keeps the layout of a body below a title with a fallback', () => {
  const { tree, layout } = parseWithLayout('::: note "A"\n1. hello\n2. there\n:::\n')
  const [note] = tree.children
  if (note === undefined || !('title' in note) || note.title === undefined) throw new TypeError('Expected a title')
  note.title.push(wiki())
  tree.extensions = [{ name: NAME, version: '1', required: false, slots: [] }]
  expect(writeWithDiagnostics(tree, { layout }).source).toBe('::: note "Af"\n1. hello\n2. there\n:::\n')
})

it('keeps the wraps of a cell in front of a fallback', () => {
  const { tree, layout } = parseWithLayout('| a |\n+ b |\n')
  const cell = nodeAt(tree, '/children/0/children/0/children/0/children/0/children/0')
  if (cell?.type !== 'cell_paragraph') throw new TypeError('Expected a cell')
  cell.children.push(wiki())
  tree.extensions = [{ name: NAME, version: '1', required: false, slots: [] }]
  expect(writeWithDiagnostics(tree, { layout }).source).toBe('| a |\n+ bf |\n')
})

it('keeps the layout of the blocks beside a fallback', () => {
  const { tree, layout } = parseWithLayout('[one]{.a}\n\nsee [One][ONE] A\n\nA\n\n[one]: u\n')
  const last = tree.children[2]
  if (last?.type !== 'paragraph') throw new TypeError('Expected a paragraph')
  last.children.push(wiki())
  tree.extensions = [{ name: NAME, version: '1', required: false, slots: [] }]
  expect(writeWithDiagnostics(tree, { layout }).source).toBe('[one]{.a}\n\nsee [One][ONE] A\n\nAf\n\n[one]: u\n')
})
