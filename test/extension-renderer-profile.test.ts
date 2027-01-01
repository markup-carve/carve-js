import { expect, it } from 'vitest'
import { colorSwatch, details, spoiler } from '../public/extensions.ts'
import { parseTree, renderTree, renderWithDiagnostics, resolveTree } from '../src/api.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'

it('only resolves a heading in a view that contains it', () => {
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form !== 'div' ? null : {
      type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: [],
    },
  }
  const options = { extensions: [box, ...spoiler().extensions], renderers: spoiler().renderers }
  const tree = parseTree(':::box\n= Title\n:::\n\n[x][Title] :spoiler[[x][Title]]', { extensions: options.extensions })
  const first = resolveTree(tree, { ...options, renderers: {
    ...options.renderers, 'test.box': { version: '1', render: (node, host) => host.blocks(node.children) },
  } })
  expect(renderTree(first).match(/href="#Title"/g)).toHaveLength(2)
  const second = resolveTree(tree, options)
  expect(renderTree(second).match(/\[x\]\[Title\]/g)).toHaveLength(2)
})

it('applies the comment profile to a denied reference as text', () => {
  const result = renderWithDiagnostics(':color[[a ![b](y)][r]]\n\n[r]: javascript:x', { ...colorSwatch(), profile: 'comment' })
  expect(result.html).toBe('<p>a [img: b]</p>')
  expect(result.diagnostics.map(d => d.code)).toEqual(['destination-denied', 'profile-construct-degraded'])
})

it('keeps task labels from before profile degradation when the renderer sees a private reference', () => {
  const result = renderWithDiagnostics(':::details\n- [x] do `secret`{=html} :spoiler[[x][r]]\n:::\n\n[r]: /url', {
    profile: 'article', extensions: [...details().extensions, ...spoiler().extensions],
    renderers: { ...details().renderers, ...spoiler().renderers },
  })
  expect(result.html).toContain('aria-label="do  x"')
})

it('ends a renderer returning its own projected claim at the limit of C2-X-092', () => {
  let calls = 0
  const result = renderWithDiagnostics(':spoiler[[x][r]]\n\n[r]: /url', {
    extensions: spoiler().extensions,
    renderers: { 'carve.spoiler': { version: '1', render: (node, host) => {
      calls++
      return { type: 'element', name: 'strong', children: [host.inlines([node])] }
    } } },
  })
  expect(calls).toBe(256)
  expect(result.html).toBe(`<p>${'<strong>'.repeat(256)}[x][r]${'</strong>'.repeat(256)}</p>`)
  expect(result.diagnostics.map(d => d.code)).toEqual(['extension-renderer-failed'])
})
