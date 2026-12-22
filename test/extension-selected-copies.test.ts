import { expect, it } from 'vitest'
import { headingPermalinks } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/api.ts'
import { cloneExpanded, type Node, sourceNode } from '../src/ast.ts'
import type { ExtensionDefinition, ExtensionRenderer } from '../src/extensions/types.ts'

const panel: ExtensionDefinition = {
  name: 'test.panel', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'panel' },
  transform: claim => claim.form === 'div' ? {
    type: 'block_extension', name: 'test.panel', version: '1', children: claim.body, fallback: [...claim.body],
  } : null,
}
const fallback: ExtensionRenderer = { version: '1', render: (node, host) => host.blocks(node.fallback ?? []) }
const nested = ':::panel\n::::panel\n= [Title][r]\n\nsee ^[a [link][r]]\n::::\n:::\n\n[see][Title]\n\n[r]: /url'

it('keeps the active fallback heading when a transform reads the resolved document', () => {
  const links = headingPermalinks()
  const { html } = renderWithDiagnostics(':::panel\n= [Title][r]\n:::\n\n[r]: /url', {
    extensions: [panel, ...links.extensions], renderers: links.renderers,
  })
  expect(html).toContain('<h1 id="Title">')
  expect(html).toContain('class="permalink"')
})

it('projects inner headings and notes to the core copy returned by an outer renderer', () => {
  const { html } = renderWithDiagnostics(nested, { extensions: [panel], renderers: { 'test.panel': fallback } })
  expect(html).toContain('<h1 id="Title">')
  expect(html).toContain('href="#Title"')
  expect(html).toContain('id="fnref1"')
  expect(html).toContain('href="#fnref1"')
})

it.each(['x', '[x][r]'])('counts a nested degradation once per authored occurrence with %s', prefix => {
  const source = ':::panel\n::::panel\n' + prefix + ' `raw`{=html}\n::::\n:::'
  const { diagnostics } = renderWithDiagnostics(source + '\n\n' + source + '\n\n[r]: /url', {
    extensions: [panel], renderers: { 'test.panel': fallback }, profile: 'article',
  })
  expect(diagnostics.filter(entry => entry.code === 'profile-construct-degraded')).toHaveLength(2)
})

it('keeps the original source through successive selective record and array copies', () => {
  const text: Node = { type: 'text', value: 'body' }
  const para: Node = { type: 'paragraph', children: [text] }
  const first = cloneExpanded([para], new Set([para]))
  const [copy] = cloneExpanded(first, new Set(first))
  if (copy?.type !== 'paragraph') throw new Error('Expected paragraph')
  expect(copy).not.toBe(first[0])
  expect(sourceNode(copy)).toBe(para)
  expect(copy.children[0]).toBe(text)
})

it('follows a shared copy across a core div and a third renderer claim', () => {
  const source = nested.replace('= [Title]', ':::::panel\n= [Title]').replace('\n::::\n', '\n:::::\n::::\n')
  const { html } = renderWithDiagnostics(source, { extensions: [panel], renderers: { 'test.panel': fallback } })
  expect(html).toContain('<h1 id="Title">')
  expect(html).toContain('id="fnref1"')
})

it('keeps fallback content valid when a transform follows three nested claims', () => {
  const source = nested.replace('= [Title]', ':::::panel\n= [Title]').replace('\n::::\n', '\n:::::\n::::\n')
  const ext: ExtensionDefinition = { ...panel, documentTransform: { transform: view => {
    view.children.push({ type: 'paragraph', children: [{ type: 'text', value: 'Added' }] })
    return view
  } } }
  const { html } = renderWithDiagnostics(source, { extensions: [ext], renderers: { 'test.panel': fallback } })
  expect(html).toContain('<p>Added</p>')
  expect(html).toContain('<h1 id="Title">')
  expect(html).toContain('id="fnref1"')
})
