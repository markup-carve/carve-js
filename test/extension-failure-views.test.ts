import { expect, it } from 'vitest'
import { parse, renderWithDiagnostics } from '../src/api.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'

const box: ExtensionDefinition = {
  name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
  transform: claim => claim.form === 'div' ? {
    type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
  } : null,
}
const failing = { extensions: [box], renderers: {
  'test.box': { version: '1', render: () => { throw new Error('test') } },
} }

it('keeps cached fallback destinations private to each document', () => {
  const cached = parse('[x][r]', { positions: false }).children[0]
  if (cached?.type !== 'paragraph') throw new Error('Expected paragraph')
  const ext: ExtensionDefinition = { ...box, transform: () => ({
    type: 'block_extension', name: 'test.box', version: '1', children: [], fallback: [cached],
  }) }
  const source = ':::box\nbody\n:::\n\n[r]: /url'
  const first = parse(source, { extensions: [ext] })
  const claim = first.children[0]
  if (claim?.type !== 'block_extension') throw new Error('Expected claim')
  const expected = [{ children: [{ href: '/url' }] }]
  expect(claim.fallback).toMatchObject(expected)
  renderWithDiagnostics(source, { extensions: [ext], renderers: {
    'test.box': { version: '1', render: (node, host) => host.blocks(node.fallback ?? []) },
  } })
  expect(claim.fallback).toMatchObject(expected)
})

it('counts one profile loss per shared reference in the two isolated claim slots', () => {
  const ext: ExtensionDefinition = { ...box, matcher: { form: 'inline', name: 'box' }, transform: claim =>
    claim.form === 'inline' ? { type: 'inline_extension', name: 'test.box', version: '1',
      children: claim.children, fallback: claim.children } : null }
  const { diagnostics } = renderWithDiagnostics(':box[[a][r]]\n\n[r]: /url', {
    extensions: [ext], profile: 'minimal', renderers: {
      'test.box': { version: '1', render: (node, host) => host.inlines(node.children) },
    },
  })
  expect(diagnostics.filter(entry => entry.code === 'profile-construct-degraded' && entry.path?.startsWith('/children/0'))).toHaveLength(1)
})

it('omits discarded backlinks and keeps independent references to a named note', () => {
  const source = ':::box\nsee ^[a [link][r]] and [^n]\n:::\n\n[r]: /url\n\n[^n]: my note'
  expect(renderWithDiagnostics(source, failing).html).not.toContain('doc-endnotes')
  const { html } = renderWithDiagnostics(source + '\n\noutside [^n]', failing)
  expect(html).toContain('my note')
  expect(html.match(/role="doc-backlink"/g)).toHaveLength(1)
  expect(html).not.toContain('href="#fnref1"')
})

it('keeps cross-references in plain captions unresolved after renderer failure', () => {
  const { html } = renderWithDiagnostics('= Title\n\n:::box\n{{ b @code }}\n^ Look </#Title>\n:::', failing)
  expect(html).toContain('Look &lt;/#Title&gt;')
})
