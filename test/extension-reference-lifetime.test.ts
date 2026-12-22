import { expect, expectTypeOf, it } from 'vitest'
import { colorSwatch, details, spoiler } from '../public/extensions.ts'
import { parseTree, renderTree, renderWithDiagnostics, resolveTree } from '../src/api.ts'
import type { IncludeNode } from '../src/ast.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { includeOrigin } from '../src/snippet-marks.ts'

it('keeps ordinary heading links aligned with headings on a reused parse', () => {
  const options = spoiler()
  const parsed = parseTree('= Title\n\n[x][Title] :spoiler[y]', { extensions: options.extensions })
  const first = resolveTree(parsed, { ...options, headingIds: 'keep-case' })
  expect(renderTree(first)).toContain('href="#Title"')
  resolveTree(parsed, { ...options, headingIds: 'lower' })
  const html = renderTree(first)
  expect(html).toContain('id="title"')
  expect(html).toContain('href="#title"')
})

it('uses a distinct scope for each include promoted by a transform', () => {
  expectTypeOf(includeOrigin).returns.toEqualTypeOf<IncludeNode>()
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form !== 'div' ? null : {
      type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
    },
    documentTransform: { transform: view => {
      const claim = view.children[0]
      if (claim?.type !== 'block_extension') throw new Error('Expected the box')
      const include = claim.fallback[0]
      const def = include?.type === 'include' ? include.children?.[1] : undefined
      if (def?.type !== 'link_reference_definition') throw new Error('Expected the included definition')
      def.href = '/second'
      view.children = [...claim.children, ...claim.fallback]
      return view
    } },
  }
  const result = renderWithDiagnostics(':::box\n{{ a }}\n:::', {
    extensions: [box], includes: () => ({ id: 'a', text: '[x][r]\n\n[r]: /first' }),
    renderers: { 'test.box': { version: '1', render: (node, host) => host.blocks(node.children) } },
  })
  expect(result.html).toBe('<p><a href="/first">x</a></p>\n<p><a href="/second">x</a></p>')
})

it('preserves the effective image reference through a paragraph attribute merge', () => {
  const options = details()
  const parsed = parseTree(':::details\n{.x}\n![y][r]\n:::\n\n[r]: /url "Tip"', { extensions: options.extensions })
  const active = resolveTree(parsed, options)
  resolveTree(parsed)
  const claim = active.document.children[0]
  const paragraph = claim?.type === 'block_extension' ? claim.slots?.['body']?.[0] : undefined
  if (paragraph?.type !== 'paragraph') throw new Error('Expected the body')
  const image = Object.freeze(paragraph.children[0])
  const html = renderTree(active)
  expect(html).toContain('src="/url"')
  expect(html).toContain('title="Tip"')
  expect(html).toContain('class="x"')
  expect(image).not.toHaveProperty('src')
})

it('lets a callback freeze a private fallback link without modifying the staged tree', () => {
  const options = colorSwatch()
  const parsed = parseTree(':color[[x][r]]\n\n[r]: /url', { extensions: options.extensions })
  const active = resolveTree(parsed, { renderers: {
    'carve.colorSwatch': { version: '1', render: (node, host) => {
      if (node.type !== 'inline_extension' || !node.fallback) throw new Error('Expected an inline claim')
      Object.freeze(node.fallback[0])
      return host.inlines(node.fallback)
    } },
  } })
  const paragraph = active.document.children[0]
  const claim = paragraph?.type === 'paragraph' ? paragraph.children[0] : undefined
  if (claim?.type !== 'inline_extension') throw new Error('Expected a color claim')
  for (let i = 0; i < 2; i++) expect(renderTree(active)).toBe('<p><a href="/url">x</a></p>')
  expect(claim.fallback?.[0]).not.toHaveProperty('href')
})
