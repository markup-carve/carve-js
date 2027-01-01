// markup-carve/carve-rs#6478, C2-X-092: at most 256 renderer calls nest; the node whose call would be deeper writes its fallback.
import { describe, expect, it } from 'vitest'
import type { Block, BlockExtensionNode, DocumentNode, Inline, InlineExtensionNode } from '../src/ast.ts'
import type { ExtensionRenderer, RenderFunction } from '../src/extensions/types.ts'
import { renderWithDiagnostics } from '../src/index.ts'

const LIMIT = 256
const text = (value: string): Inline => ({ type: 'text', value })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })

function note(name = 'ex.note', children: Block[] = []): BlockExtensionNode {
  return { type: 'block_extension', name, version: '1', children, fallback: [paragraph(text('f'))] }
}

function rendered(children: Block[], renderers: Record<string, RenderFunction>) {
  const names = Object.keys(renderers)
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children,
    extensions: names.map((name) => ({ name, version: '1', required: false, slots: [] })) }
  let calls = 0
  const counted = (render: RenderFunction): ExtensionRenderer => ({ version: '1', render: (node, host) => { calls++; return render(node, host) } })
  const result = renderWithDiagnostics(document, {
    renderers: Object.fromEntries(names.map((name) => [name, counted(renderers[name]!)])),
  })
  return { html: result.html, calls: () => calls, codes: result.diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`.trimEnd()) }
}

const count = (html: string, part: string): number => html.split(part).length - 1

describe('a renderer whose content leads back to its node', () => {
  const wraps: [string, (node: Block) => Block, string][] = [
    ['the node itself', (node) => node, ''],
    ['a copy of the node', (node) => ({ ...node }), ''],
    ['a quote', (node) => quote(node), '<blockquote>'],
    ['a list', (node) => ({ type: 'list', marker: { kind: 'bullet' }, spacing: 'loose', children: [{ type: 'list_item', children: [node] }] }), '<li>'],
    ['a div', (node) => ({ type: 'div', children: [node] }), '<div>'],
  ]
  it.each(wraps)('ends at the limit through %s', (_name, wrap, tag) => {
    const out = rendered([note()], { 'ex.note': (node, host) => host.blocks([wrap(node as Block)]) })
    expect(out.calls()).toBe(LIMIT)
    expect(count(out.html, '<p>f</p>')).toBe(1)
    if (tag !== '') expect(count(out.html, tag)).toBe(LIMIT)
    expect(out.codes).toHaveLength(1)
    expect(out.codes[0]).toMatch(/^extension-renderer-failed/)
  })

  it('ends with 30 quotes around each call, far below the limit of the call stack', () => {
    const out = rendered([note()], { 'ex.note': (node, host) => {
      let inner = node as Block
      for (let level = 0; level < 30; level++) inner = quote(inner)
      return host.blocks([inner])
    } })
    expect([out.calls(), count(out.html, '<blockquote>')]).toEqual([LIMIT, 30 * LIMIT])
  })

  it('ends through inline content', () => {
    const inline: InlineExtensionNode = { type: 'inline_extension', name: 'ex.mark', version: '1', children: [], fallback: [text('f')] }
    const out = rendered([paragraph(inline)], { 'ex.mark': (node, host) =>
      host.inlines([{ type: 'strong', children: [node as Inline] }]) })
    expect(out.calls()).toBe(LIMIT)
    expect(out.html).toBe(`<p>${'<strong>'.repeat(LIMIT)}f${'</strong>'.repeat(LIMIT)}</p>`)
  })

  it('ends through a second renderer, where the two count together', () => {
    const [a, b] = [note('ex.a'), note('ex.b')]
    const out = rendered([a], { 'ex.a': (_, host) => host.blocks([quote(b)]), 'ex.b': (_, host) => host.blocks([quote(a)]) })
    expect([out.calls(), count(out.html, '<blockquote>'), count(out.html, '<p>f</p>')]).toEqual([LIMIT, LIMIT, 1])
  })

  it('does not double the calls at every level where the content holds the node twice', () => {
    const out = rendered([note()], { 'ex.note': (node, host) => host.blocks([node as Block, node as Block]) })
    expect(out.calls()).toBe(LIMIT)
    expect(count(out.html, '<p>f</p>')).toBe(LIMIT + 1)
  })
})

describe('renderer calls within the limit', () => {
  function chain(length: number): Block {
    let inner: Block = paragraph(text('end'))
    for (let level = 0; level < length; level++) inner = note('ex.note', [inner])
    return inner
  }
  const own: Record<string, RenderFunction> = { 'ex.note': (node, host) => host.blocks(node.children as Block[]) }

  it('take a tree of copies that is as deep as the limit, and one level more writes one fallback', () => {
    const grow = (levels: number): Record<string, RenderFunction> => {
      let left = levels
      return { 'ex.note': (_, host) => --left === 0 ? { type: 'text', value: 'end' } : host.blocks([quote(note())]) }
    }
    expect(rendered([note()], grow(LIMIT))).toMatchObject({ codes: [] })
    const over = rendered([note()], grow(LIMIT + 1))
    expect([over.calls(), count(over.html, '<p>f</p>'), over.codes.length]).toEqual([LIMIT, 1, 1])
  })

  it('do not count siblings, in the document or in one content', () => {
    const many = Array.from({ length: 1000 }, () => note())
    expect(rendered(many, { 'ex.note': () => ({ type: 'text', value: 'x' }) })).toMatchObject({ codes: [] })
    const inside = rendered([note('ex.all', many)], { 'ex.all': (node, host) => host.blocks(node.children as Block[]),
      'ex.note': () => ({ type: 'text', value: 'x' }) })
    expect([inside.calls(), inside.codes]).toEqual([1001, []])
    expect(rendered([chain(20), chain(20)], own)).toMatchObject({ codes: [] })
  })

  it('start again for the next node of the document after the limit was reached', () => {
    const out = rendered([note(), note()], { 'ex.note': (node, host) => host.blocks([node as Block]) })
    expect(out.calls()).toBe(2 * LIMIT)
    expect(out.codes).toEqual(['extension-renderer-failed /children/0', 'extension-renderer-failed /children/1'])
  })
})
