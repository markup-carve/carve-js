import { expect, it } from 'vitest'
import { details, spoiler } from '../public/extensions.ts'
import { parseTree, renderWithDiagnostics } from '../src/api.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { withSnippetLimits } from '../src/harness-limits.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const failure = { version: '1', render: () => { throw new Error('test') } }
const tree = (source: string) => parseTree(source, { positions: false }).document

it('reports a transform-added snippet when diffing unequal trees under strict losses', () => {
  const ext = box(true)
  ext.documentTransform = { transform: view => {
    view.children.push(...tree('Hi {{ $s }}').children)
    return view
  } }
  expect(() => renderDiff(tree('before'), tree('after'), { extensions: [ext], strictLosses: true }))
    .toThrow('snippet-unexpanded-transform')
})

it.each(['sourceLines', 'roundtrip'] as const)('compares unchanged note placement with %s enabled', key => {
  const source = 'see ^[live]\n\n::: footnotes\nbody *here*\n:::\n\n'
  const html = renderDiff(parseTree(source + 'old').document, parseTree(source + 'new').document, { [key]: true })
  expect(html.match(/body /g)).toHaveLength(1)
  expect(html.match(/role="doc-endnotes"/g)).toHaveLength(1)
  expect(html).toContain('carve-diff')
})

it('pairs repeated fallback notes in declared slot order even when the object keys are reversed', () => {
  const ext: ExtensionDefinition = { ...box(true), slots: { first: { kind: 'inline' }, second: { kind: 'inline' } },
    transform: c => c.form === 'inline' ? {
      type: 'inline_extension', name: 'test.box', version: '1', children: [],
      slots: { second: c.children, first: c.children }, fallback: [...c.children, ...c.children],
    } : null }
  const { html } = renderWithDiagnostics(':box[^[note]]', {
    extensions: [ext], renderers: { 'test.box': { version: '1', render: (node, host) => host.inlines(node.fallback ?? []) } },
  })
  expect(html.match(/<sup>.<\/sup>/g)).toEqual(['<sup>1</sup>', '<sup>2</sup>'])
})

it.each(['</#a>', 'ABC'])('charges %s in the placement before a later note-bearing paragraph', display => {
  const source = '{#a}\n= Title\n\n*[ABC]: Title\n\n::: footnotes\nfirst ' + display + '\n:::\n\nsecond ' + display + ' :spoiler[^[note]]'
  const { html, diagnostics } = withSnippetLimits({ derivedTextBytes: 5 }, () => renderWithDiagnostics(source, spoiler()))
  expect(html).toContain(display === 'ABC' ? 'first <abbr title="Title">ABC</abbr>' : 'first <a href="#a">Title</a>')
  expect(html).toContain(display === 'ABC' ? 'second ABC' : 'second <a href="#a">a</a>')
  expect(diagnostics.filter(d => d.code === 'derived-text-budget').map(d => d.path)).toEqual(['/children/3/children/1'])
})

it('never runs a nested claim hidden by a failed parent or reserves its generated ID', () => {
  const source = '::: footnotes\n::::details "Title"\nbody :box[^[lost]]\n::::\n:::\n\n:box[ok]'
  const calls: string[] = []
  const { html } = renderWithDiagnostics(source, { extensions: [...details().extensions, box(true)],
    renderers: { 'carve.details': failure, 'test.box': { version: '1', render: (node, host) => {
      calls.push(host.plainText(node.children))
      return { type: 'text', value: host.nextId('test') }
    } } } })
  expect(calls).toEqual(['ok'])
  expect(html).toContain('<p>test-1</p>')
})

it.each(['details', 'spoiler'])('writes the final depth of a %s around a failed block claim', name => {
  const ext: ExtensionDefinition = { ...box(false), matcher: { form: 'div', name: 'box' },
    transform: c => c.form === 'div' ? { type: 'block_extension', name: 'test.box', version: '1',
      children: c.body, fallback: c.body } : null }
  const bundle = name === 'details' ? details() : spoiler()
  const options = { extensions: [...bundle.extensions, ext], renderers: { ...bundle.renderers, 'test.box': failure } }
  const source = '::: footnotes\n::::' + name + ' "Title"\n:::::box\n^[lost]\n:::::\n::::\n:::'
  expect(renderWithDiagnostics(source, options).html).toBe(renderWithDiagnostics(source.replace('^[lost]', '[^]'), options).html)
})

it('does not count the canceled section in the label IDs of subsequent admonitions', () => {
  const source = '::: footnotes "Title"\n:::\n\n:box[^[lost]]\n\n::: note "Tip"\nbody\n:::'
  const options = { extensions: [box(true)], renderers: { 'test.box': failure } }
  expect(renderWithDiagnostics(source, options).html).toBe(renderWithDiagnostics(source.replace('^[lost]', '[^]'), options).html)
})

it('uses the released ordinal even when the following admonition contains the last reference', () => {
  const source = '{#adm-1}\n= Heading\n\n::: footnotes "Title"\n:::\n\n::: note "Tip"\n:box[^[lost]]\n:::'
  const options = { extensions: [box(true)], renderers: { 'test.box': failure }, idPrefix: 'post-' }
  expect(renderWithDiagnostics(source, options).html).toBe(renderWithDiagnostics(source.replace('^[lost]', '[^]'), options).html)
})
