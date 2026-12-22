import { expect, it } from 'vitest'
import { details } from '../public/extensions.ts'
import { parseTree, renderTree, renderWithDiagnostics, resolveTree } from '../src/api.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'

const box: ExtensionDefinition = {
  name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
  transform: claim => claim.form !== 'div' ? null : {
    type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
  },
}

it('keeps the active heading and inline note identities when the renderer returns the shared fallback', () => {
  for (const destination of ['', '\n\n[r]: /url']) {
    const source = ':::box\n= [Title][r]\n\nsee ^[a [link][r]]\n:::\n\n[see][Title]' + destination
    const { html } = renderWithDiagnostics(source, {
      extensions: [box], renderers: { 'test.box': { version: '1', render: (node, host) => {
        if (node.type !== 'block_extension') throw new Error('Expected box')
        return host.blocks(node.fallback)
      } } },
    })
    expect(html).toContain('id="Title"')
    expect(html).toContain('href="#Title"')
    expect(html).toContain('id="fnref1"')
    expect(html).toContain('href="#fnref1"')
    if (destination) expect(html).toContain('<a href="/url">link</a>')
  }
})

it('uses the returned named definition for this render only', () => {
  const tree = parseTree(':::details\n{{ b }}\n:::', {
    extensions: details().extensions, includes: () => ({ id: 'b', text: '[r]: /inner\n\nhi[^n]\n\n[^n]: [note][r]' }),
  })
  const first = resolveTree(tree, { renderers: {
    'carve.details': { version: '1', render: (node, host) => {
      const blocks = node.slots?.['body'] ?? []
      const include = blocks.find(child => child.type === 'include')
      const note = include?.children?.find(child => child.type === 'footnote')
      const paragraph = note?.children[0]
      if (paragraph?.type !== 'paragraph') throw new Error('Expected a note paragraph')
      const link = paragraph.children[0]
      if (link?.type === 'link') link.href = '/changed'
      return host.blocks(blocks)
    } },
  } })
  const second = resolveTree(tree)
  const before = renderTree(second)
  const html = renderTree(first)
  expect(html).toContain('<a href="/changed">note</a>')
  expect(html).toContain('href="#fnref1"')
  expect(renderTree(second)).toBe(before)
  expect(renderTree(resolveTree(tree, details()))).toContain('<a href="/inner">note</a>')
})
