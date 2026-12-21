import { expect, it } from 'vitest'
import { headingPermalinks } from '../public/extensions.ts'
import { parseTree, renderTree, renderWithDiagnostics, resolveTree } from '../src/api.ts'
import { forEachSlot, type Node } from '../src/ast.ts'
import type { ExtensionDefinition, ExtensionRenderer } from '../src/extensions/types.ts'

const box: ExtensionDefinition = {
  name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
  transform: claim => claim.form === 'div' ? {
    type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
  } : null,
}
const inline: ExtensionDefinition = {
  ...box, matcher: { form: 'inline', name: 'box' },
  transform: claim => claim.form === 'inline' ? {
    type: 'inline_extension', name: 'test.box', version: '1', children: claim.children, fallback: claim.children,
  } : null,
}
const fallback: ExtensionRenderer = { version: '1', render: (node, host) => host.blocks(node.fallback ?? []) }
const renderers = { 'test.box': { version: '1', render: () => { throw new Error('test') } } }
const failed = { extensions: [inline], renderers }

it('retains a shared heading identity when no reference destination resolves', () => {
  const links = headingPermalinks()
  const { html } = renderWithDiagnostics(':::box\n= [Title][r]\n:::\n\n[see][Title]', {
    extensions: [box, ...links.extensions], renderers: { ...links.renderers, 'test.box': fallback },
  })
  expect(html).toContain('<h1 id="Title">')
  expect(html).toContain('class="permalink"')
})

it('projects spans derived from supplied table marks to a shared fallback', () => {
  const { document } = parseTree(':::box\n| [x][r] | < |\n:::\n\n[r]: /url', { extensions: [box] })
  const pending: Node[] = [document]
  for (const node of pending) {
    if (node.type === 'table_cell') delete node.colspan
    forEachSlot(node, children => { for (const child of children) pending.push(child) })
  }
  expect(renderTree(resolveTree(document, { extensions: [box], renderers: { 'test.box': fallback } })))
    .toContain('colspan="2"')
})

it('drops notes reachable only through discarded references', () => {
  expect(renderWithDiagnostics(':box[[^n]]\n\n[^n]: see[^m]\n\n[^m]: body', failed).html).not.toContain('doc-endnotes')
})

it('keeps independently referenced definitions inside a failed include claim', () => {
  const ext: ExtensionDefinition = { ...box, transform: claim => claim.form === 'div' ? {
    type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: [],
  } : null }
  const text = '{$s}: link[^n]\n\n[^n]: see[^m]\n\n[^m]: body'
  const { html } = renderWithDiagnostics('before {{ $s }}\n\n:::box\n{{ a }}\n:::', {
    extensions: [ext], includes: () => ({ id: 'a', text }), renderers,
  })
  expect(html).toContain('href="#fn2"')
  expect(html).toContain('id="fn2"')
})

it('filters claims that fail while generating a note body', () => {
  const { html } = renderWithDiagnostics('see[^n]\n\n[^n]: :box[^[inner]]', failed)
  expect(html).toContain('id="fn1"')
  expect(html).not.toContain('id="fn2"')
})

it.each([true, false])('keeps empty placement directives before or after a failing claim (%s)', before => {
  const blocks = ['::: footnotes "Notes"\nbody\n:::', ':box[^[a]]']
  const { html } = renderWithDiagnostics((before ? blocks : blocks.reverse()).join('\n\n'), failed)
  expect(html).toContain('<div class="footnotes">')
  expect(html).toContain('Notes')
  expect(html).toContain('<p>body</p>')
  expect(html).not.toContain('doc-endnotes')
})
