import { expect, expectTypeOf, it } from 'vitest'
import { smartQuotes, spoiler } from '../public/extensions.ts'
import { parseTree, render, renderTree, resolveTree } from '../src/api.ts'
import type { ImageNode, TableNode } from '../src/ast.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { copyDestination, rendererOrigin } from '../src/resolve-extension.ts'

it('indexes both ordinary and rendered heading references under the chosen typography', () => {
  const options = spoiler()
  const html = render('= "Title"\n\n[x]["Title"] :spoiler[[x]["Title"]]', {
    extensions: [...smartQuotes({ locale: 'ja' }).extensions, ...options.extensions], renderers: options.renderers,
  })
  expect(html.match(/<a href="#[^"]+">x<\/a>/g)).toHaveLength(2)
})

it('keeps an outside reference with the heading in the selected claim body', () => {
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form !== 'div' ? null : {
      type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
    },
  }
  const parsed = parseTree(':::box\n= [Title][r]\n:::\n\n[x][Title]\n\n[r]: /url', { extensions: [box] })
  const first = resolveTree(parsed, { renderers: {
    'test.box': { version: '1', render: (node, host) => host.blocks(node.children) },
  } })
  resolveTree(parsed, { headingIds: 'lower' })
  const html = renderTree(first)
  expect(html).toContain('id="Title"')
  expect(html).toContain('href="#Title"')
})

it('writes the projected inline note body with its original number and backlink', () => {
  const parsed = parseTree(':spoiler[see ^[a [link][r]]]\n\n[r]: /url', { extensions: spoiler().extensions })
  const first = resolveTree(parsed, { renderers: {
    'carve.spoiler': { version: '1', render: (node, host) => {
      if (node.type !== 'inline_extension') throw new Error('Expected an inline claim')
      const note = node.children.find(child => child.type === 'inline_footnote')
      const link = note?.children.find(child => child.type === 'link')
      if (link) link.href = '/changed'
      return host.inlines(node.children)
    } },
  } })
  const second = resolveTree(parsed)
  const html = renderTree(first)
  expect(html).toContain('<a href="/changed">link</a>')
  expect(html).toContain('role="doc-backlink"')
  expect(renderTree(second)).toContain('<a href="/url">link</a>')
})

it('retains the concrete kind for renderer origins and merged images', () => {
  const table: TableNode = { type: 'table', children: [], columns: [] }
  expectTypeOf(rendererOrigin(table)).toEqualTypeOf<TableNode>()
  expectTypeOf(copyDestination).parameters.toEqualTypeOf<[ImageNode, ImageNode]>()
})
