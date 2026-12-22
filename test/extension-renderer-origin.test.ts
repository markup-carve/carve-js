import { expect, it } from 'vitest'
import { colorSwatch, details, spoiler } from '../public/extensions.ts'
import { parseTree, renderTree, renderWithDiagnostics, resolveTree } from '../src/api.ts'

it('reads the current heading id inside a previously resolved renderer view', () => {
  const options = spoiler()
  const parsed = parseTree('= Title\n\n:spoiler[[x][Title]]', { extensions: options.extensions })
  const first = resolveTree(parsed, { ...options, headingIds: 'keep-case' })
  expect(renderTree(first)).toContain('href="#Title"')
  resolveTree(parsed, { ...options, headingIds: 'lower' })
  expect(renderTree(first)).toContain('href="#title"')
})

it('keeps the included definition inside wrappers returned by the renderer', () => {
  const result = renderWithDiagnostics('[r]: /outer "Outer"\n\n{{ b }}', {
    extensions: colorSwatch().extensions,
    includes: () => ({ id: 'b', text: '[r]: /inner\n\n:color[[text][r]]' }),
    renderers: { 'carve.colorSwatch': { version: '1', render: (node, host) => {
      if (node.type !== 'inline_extension') throw new Error('Expected an inline claim')
      return host.inlines([{ type: 'strong', children: node.fallback ?? [] }])
    } } },
  })
  expect(result.html).toBe('<p><strong><a href="/inner">text</a></strong></p>')
})

it('locates dropped attributes on the claim even when the host receives a private copy', () => {
  for (const body of ['x', '[x][r]']) {
    const result = renderWithDiagnostics('{data-carve-snippet=x}\n:::details\n' + body + '\n:::\n\n[r]: /url', {
      extensions: details().extensions,
      renderers: { 'carve.details': { version: '1', render: (node, host) => ({
        type: 'element', name: 'div', attributes: host.attributes(node), children: [host.blocks(node.slots?.['body'] ?? [])],
      }) } },
    })
    expect(result.diagnostics).toMatchObject([{ code: 'carrier-attribute-dropped', path: '/children/0' }])
  }
})
