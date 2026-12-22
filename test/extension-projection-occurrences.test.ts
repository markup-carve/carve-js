import { expect, it } from 'vitest'
import { details } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/api.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'

function panel(repeat = false): ExtensionDefinition {
  return {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => {
      if (claim.form !== 'div') return null
      const body = repeat ? [...claim.body, ...claim.body] : claim.body
      return { type: 'block_extension', name: 'test.box', version: '1', children: body, fallback: body }
    },
  }
}

const boxSource = '::::box\n= [Title][r]\n\nsee ^[a [link][r]]\n::::'

it('projects a nested shared body even with no resolved destinations', () => {
  const options = details()
  const { html } = renderWithDiagnostics(':::details\n' + boxSource + '\n:::\n\n[see][Title]', {
    extensions: [...options.extensions, panel()], renderers: options.renderers,
  })
  expect(html).toContain('id="Title"')
  expect(html).toContain('id="fnref1"')
})

it('pairs each repeated occurrence with the matching active heading and inline note', () => {
  const { html } = renderWithDiagnostics(boxSource + '\n\n[see][Title]\n\n[r]: /url', {
    extensions: [panel(true)], renderers: {
      'test.box': { version: '1', render: (node, host) => host.blocks(node.fallback ?? []) },
    },
  })
  for (const id of ['Title', 'Title-2', 'fnref1', 'fnref2']) expect(html.split('id="' + id + '"')).toHaveLength(2)
})

it('finds the exact promoted include for snippets on either side of the claim', () => {
  const extension = panel()
  extension.documentTransform = { transform: view => {
    const index = view.children.findIndex(node => node.type === 'block_extension')
    const claim = view.children[index]
    if (claim?.type !== 'block_extension') throw new Error('Expected the claim')
    const file = claim.fallback[0]
    const def = file?.type === 'include' ? file.children?.find(child => child.type === 'link_reference_definition') : undefined
    if (!def) throw new Error('Expected an included definition')
    def.href = '/second'
    view.children.splice(index, 1, ...claim.fallback, ...claim.children)
    return view
  } }
  const { html } = renderWithDiagnostics('see {{ $s }}\n\n:::box\n{{ a }}\n:::\n\nsee {{ $s }}', {
    extensions: [extension], includes: () => ({ id: 'a', text: '[x][r]\n\n[r]: /first\n\n{$s}: [link][r]' }),
    renderers: { 'test.box': { version: '1', render: (node, host) => host.blocks(node.fallback ?? []) } },
  })
  expect(html.match(/href="\/first">link/g)).toHaveLength(2)
  expect(html).toContain('href="/second">x')
})
