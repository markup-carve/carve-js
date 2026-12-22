import { expect, it } from 'vitest'
import { details } from '../public/extensions.ts'
import { parseTree, renderBlockFragments, renderWithDiagnostics } from '../src/api.ts'
import type { FootnoteRefNode } from '../src/ast.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const failure = { version: '1', render: () => { throw new Error('test') } }
const failed = { extensions: [box(true)], renderers: { 'test.box': failure } }

it.each(['', '\n\nHi ^[note]\n\n:::footnotes\nbody\n:::'])('keeps included templates in their file with %s', suffix => {
  const text = '---\ntitle: Hello\n---\n\n*[X]: Long thing\n\nX\n\n{$s}: x\n\nhello {{ $s }}' + suffix
  const tree = (word: string) => parseTree('{{ a }}\n\n' + word, { includes: () => ({ id: 'a', text }) }).document
  const html = renderDiff(tree('old'), tree('new'), { roundtrip: true })
  expect(html).not.toContain('data-carve-frontmatter')
  expect(html).not.toContain('data-carve-abbreviations')
  expect(html).toContain('data-carve-snippet-scope="include"')
})

it('deletes a removed directive body once without marking unchanged notes', () => {
  const before = parseTree(':::footnotes\nbody\n:::\n\nhi ^[yes]').document
  const html = renderDiff(before, parseTree('hi ^[yes]').document)
  expect(html.match(/<p>body<\/p>/g)).toHaveLength(1)
  expect(html.match(/role="doc-endnotes"/g)).toHaveLength(1)
  expect(html).not.toContain('<ins class="carve-diff">')
})

it('discards one cached named reference while keeping the next claim live', () => {
  const ref: FootnoteRefNode = { type: 'footnote_ref', namespace: 'footnote', key: 'n' }
  const ext: ExtensionDefinition = { ...box(false), transform: c => c.form === 'inline' ? {
    type: 'inline_extension', name: 'test.box', version: '1', children: [...c.children, ref], fallback: c.children,
  } : null }
  const { html } = renderWithDiagnostics(':box[bad] :box[good]\n\n[^n]: body', {
    extensions: [ext], renderers: { 'test.box': { version: '1', render: (node, host) => {
      if (host.plainText(node.children).startsWith('bad')) throw new Error('test')
      return host.inlines(node.children)
    } } },
  })
  expect(html).toContain('id="fnref1-2"')
  expect(html).toContain('href="#fnref1-2"')
  expect(html).not.toContain('href="#fnref1"')
})

it('returns the emitted ID to a renderer after a pending directive', () => {
  const observed: string[] = []
  const source = '::: footnotes\n:::\n\n:box[^[note]]'
  const { html } = renderWithDiagnostics(source, {
    extensions: [box(true)], renderers: { 'test.box': { version: '1', render: (node, host) => {
      const id = host.nextId('test')
      observed.push(id)
      return { type: 'element', name: 'span', attributes: [['id', id]], children: [
        { type: 'text', value: String(id.length) }, host.inlines(node.children),
      ] }
    } } },
  })
  expect(observed).toEqual(['test-1'])
  expect(html).toContain('<span id="test-1">6')
})

it('attaches streamed endnotes to the first surviving reference', () => {
  const tree = parseTree(':box[^[lost]]\n\nlive ^[yes]', { extensions: failed.extensions }).document
  const blocks = renderBlockFragments(tree, failed)
  expect(blocks[0]).not.toContain('doc-endnotes')
  expect(blocks[1]).toContain('doc-endnotes')
})

it('renders a pending placement with the final block depth of the ordinary div', () => {
  const ext = details()
  const options = { extensions: [...ext.extensions, ...failed.extensions], renderers: { ...ext.renderers, ...failed.renderers } }
  const body = '::: footnotes\n::::details "Title"\nbody\n::::\n:::'
  const { html } = renderWithDiagnostics(body + '\n\n:box[^[lost]]', options)
  expect(html).toContain(renderWithDiagnostics(body, options).html)
})

it.each([
  '::: footnotes ":box[^[lost]]"\nDETAILS\n:::',
  '::: footnotes\nDETAILS\n\n:box[^[lost]]\n:::',
  '::: footnotes\n:box[^[lost]]\n\nDETAILS\n:::',
])('gives sibling renderers the final depth when a directive loses its own note in %s', pattern => {
  const ext = details()
  const options = { extensions: [...ext.extensions, ...failed.extensions], renderers: { ...ext.renderers, ...failed.renderers } }
  const source = pattern.replace('DETAILS', '::::details "Title"\nbody\n::::')
  expect(renderWithDiagnostics(source, options).html).toBe(renderWithDiagnostics(source.replace('^[lost]', '[^]'), options).html)
})
