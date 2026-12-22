import { expect, expectTypeOf, it } from 'vitest'
import { ancestorTypes } from '../lint/block-path.ts'
import { parseTree, renderTree, resolveTree } from '../src/api.ts'
import type { Node } from '../src/ast.ts'
import type { ExtensionDefinition, ExtensionRenderer } from '../src/extensions/types.ts'
import { details } from '../public/extensions.ts'

it('retains AST kinds when walking named slots and fallbacks', () => {
  const types = new Map<string, Node['type']>([
    ['', 'document'], ['/children/0', 'block_quote'], ['/children/0/children/0', 'block_extension'],
  ])
  expectTypeOf(ancestorTypes).parameter(1).toEqualTypeOf<ReadonlyMap<string, Node['type']>>()
  for (const step of ['slots/children', 'slots/body', 'fallback']) {
    const ancestors = ancestorTypes('/children/0/children/0/' + step + '/0', types)
    expectTypeOf(ancestors).toEqualTypeOf<Node['type'][]>()
    expect(ancestors).toEqual(['block_extension', 'block_quote', 'document'])
  }
})

const box: ExtensionDefinition = {
  name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
  transform: claim => claim.form !== 'div' ? null : {
    type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
  },
}

it('uses one included note for an earlier snippet and the selected body, including staged renders', () => {
  const text = '[r]: /inner\n\n{$s}: link[^n]\n\nhi[^n]\n\n[^n]: [note][r]'
  const options = { extensions: [box], includes: () => ({ id: 'b', text }) }
  const renderer: ExtensionRenderer = { version: '1', render: (node, host) => host.blocks(node.children) }
  for (const renderers of [{}, { 'test.box': renderer }]) {
    const source = '[r]: /outer\n\nHi {{ $s }}\n\n:::box\n{{ b }}\n:::'
    const view = resolveTree(parseTree(source, options), { ...options, renderers })
    const claim = view.document.children.at(-1)
    if (claim?.type !== 'block_extension') throw new Error('Expected the box')
    const include = ('test.box' in renderers ? claim.children : claim.fallback)[0]
    if (include?.type !== 'include') throw new Error('Expected the included file')
    expect(view.resolution.notes).toHaveLength(1)
    expect(view.resolution.notes[0]?.definition).toBe(include.children?.at(-1))
    expect(renderTree(view)).toContain('<a href="/inner">note</a>')
    expect(renderTree(view)).toContain('id="fnref1-2"')
  }
})

it('exposes frozen staged link and image destinations to a renderer and its host', () => {
  const { extensions } = details()
  const parsed = parseTree(':::details\n[x][r] ![y][r]\n:::\n\n[r]: /url "Tip"', { extensions })
  const seen: Node[][] = []
  const renderer: ExtensionRenderer = { version: '1', render: (node, host) => {
    const body = node.slots?.['body'] ?? []
    seen.push(body)
    return host.blocks(body)
  } }
  const active = resolveTree(parsed, { renderers: { 'carve.details': renderer } })
  resolveTree(parsed)
  const claim = active.document.children[0]
  const paragraph = claim?.type === 'block_extension' ? claim.slots?.['body']?.[0] : undefined
  if (paragraph?.type !== 'paragraph') throw new Error('Expected a paragraph')
  for (const node of paragraph.children) Object.freeze(node)
  Object.freeze(paragraph.children)
  Object.freeze(paragraph)
  expect(renderTree(active)).toContain('<a href="/url" title="Tip">x</a>')
  expect(seen[0]).toMatchObject([{ children: [{ href: '/url', tooltip: 'Tip' }, { type: 'text' }, { src: '/url', tooltip: 'Tip' }] }])
  expect(paragraph.children[0]).not.toHaveProperty('href')
  expect(paragraph.children[2]).not.toHaveProperty('src')
})
