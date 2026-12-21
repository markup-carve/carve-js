import { expect, it } from 'vitest'
import { renderWithDiagnostics } from '../src/api.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'

function panel(append: boolean): ExtensionDefinition {
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form === 'div' ? {
      type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
    } : null,
  }
  if (append) box.documentTransform = { transform: view => {
    view.children.push({ type: 'paragraph', children: [{ type: 'text', value: 'Added' }] })
    return view
  } }
  return box
}

it('keeps projected heading IDs in shared fallbacks after a transform appends a sibling', () => {
  const { html } = renderWithDiagnostics(':::box\n= [Title][r]\n:::\n\n[see][Title]\n\n[r]: /url', {
    extensions: [panel(true)], renderers: {
      'test.box': { version: '1', render: (node, host) => host.blocks(node.fallback ?? []) },
    },
  })
  expect(html).toContain('<h1 id="Title"><a href="/url">Title</a></h1>')
  expect(html).toContain('<a href="#Title">see</a>')
  expect(html).toContain('<p>Added</p>')
})

it('charges each authored profile loss once across isolated body and fallback lists', () => {
  for (const append of [false, true]) for (const prefix of ['x', '[x][r]']) {
    const source = ':::box\n' + prefix + ' `raw`{=html} `raw`{=html}\n:::\n\n[r]: /url'
    const { diagnostics } = renderWithDiagnostics(source, {
      extensions: [panel(append)], profile: 'article', renderers: {
        'test.box': { version: '1', render: (node, host) => host.blocks(node.children) },
      },
    })
    const losses = diagnostics.filter(entry => entry.code === 'profile-construct-degraded')
    expect(losses, prefix + ' append=' + append).toHaveLength(2)
    expect(losses[0]?.path).not.toBe(losses[1]?.path)
  }
})
