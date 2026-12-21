import { expect, it } from 'vitest'
import { details, headingPermalinks } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/api.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import type { RawInlineNode } from '../src/ast.ts'

const box: ExtensionDefinition = {
  name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
  transform: claim => claim.form === 'div' ? {
    type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
  } : null,
}

const append: ExtensionDefinition['documentTransform'] = { transform: view => {
  view.children.push({ type: 'paragraph', children: [{ type: 'text', value: 'Added' }] })
  return view
} }

it('lets navigation pin the heading ID on either side of a shared claim', () => {
  const links = headingPermalinks()
  const { html } = renderWithDiagnostics(':::box\n= [Title][r]\n:::\n\n[see][Title]\n\n[r]: /url', {
    extensions: [box, ...links.extensions], renderers: {
      ...links.renderers, 'test.box': { version: '1', render: (node, host) => host.blocks(node.fallback ?? []) },
    },
  })
  expect(html).toContain('<h1 id="Title">')
  expect(html).toContain('class="permalink"')
  expect(html).toContain('<a href="#Title">see</a>')
})

it('removes private note and heading identities when a nested renderer fails', () => {
  const outer = details()
  const source = ':::details\n::::box\n= [Title][r]\n\nsee ^[a [link][r]]\n::::\n:::\n\n[see][Title]\n\n[r]: /url'
  const { html, diagnostics } = renderWithDiagnostics(source, {
    extensions: [...outer.extensions, { ...box, documentTransform: append }], renderers: {
      ...outer.renderers, 'test.box': { version: '1', render: () => { throw new Error('test') } },
    },
  })
  expect(diagnostics.some(entry => entry.code === 'extension-renderer-failed')).toBe(true)
  expect(html).toContain('<h1>[Title][r]</h1>')
  expect(html).toContain('<p>see [^]</p>')
})

it('reports separate profile losses when two claims reuse an inline object', () => {
  const raw: RawInlineNode = { type: 'raw_inline', format: 'html', value: 'something' }
  const definition: ExtensionDefinition = {
    name: 'test.foo', version: '1', props: {}, slots: {}, matcher: { form: 'inline', name: 'foo' },
    transform: claim => claim.form === 'inline' ? {
      type: 'inline_extension', name: 'test.foo', version: '1', children: [raw, ...claim.children], fallback: [],
    } : null,
  }
  for (const extension of [definition, { ...definition, documentTransform: append }]) {
    const { diagnostics } = renderWithDiagnostics(':foo[A] :foo[B]', {
      extensions: [extension], profile: 'article', renderers: {
        'test.foo': { version: '1', render: (node, host) => host.inlines(node.children) },
      },
    })
    expect(diagnostics.filter(entry => entry.code === 'profile-construct-degraded')).toHaveLength(2)
  }
})
