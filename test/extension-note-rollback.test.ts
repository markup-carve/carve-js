import { expect, it } from 'vitest'
import { spoiler, tabs } from '../public/extensions.ts'
import { parseTree, renderWithDiagnostics } from '../src/api.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const tree = (source: string) => parseTree(source).document

it('restores pending reservations when a public ID request is rolled back', () => {
  const group = '::::tabs\n:::tab "name"\na\n:::\n::::'
  const source = [':::footnotes\n:::', group, ':box[^[lost]]', group].join('\n\n')
  const { html } = renderWithDiagnostics(source, { extensions: [...tabs().extensions, box(true)],
    renderers: { ...tabs().renderers, 'test.box': { version: '1', render: (_node, host) => {
      host.nextId('test')
      throw new Error('test')
    } } } })
  expect(html.match(/id="tabs-\d-0"/g)).toEqual(['id="tabs-1-0"', 'id="tabs-2-0"'])
})

it('does not enforce live roundtrip losses while comparing a deleted include with old notes', () => {
  const doc = parseTree('note ^[x]\n\n{{ a }}', { includes: () => ({ id: 'a', text: 'bye' }) }).document
  const html = renderDiff(doc, tree('hello'), { strictLosses: true, roundtrip: true })
  expect(html).toContain('bye')
  expect(html).toContain('hello')
})

it('retains the first body loss when a later paragraph decides placement', () => {
  const source = '::: footnotes\n`first`{=latex}\n\n:spoiler[^[hello] [last](javascript:x)]\n:::'
  const out = renderWithDiagnostics(source, { ...spoiler(), maxLosses: 1 })
  expect(out.diagnostics.map(d => d.code)).toEqual(['raw-format-dropped'])
})

it('highlights a deleted fence before its replacement and escapes the deleted result', () => {
  const calls: string[] = []
  const html = renderDiff(tree('```\nold\n```'), tree('```\nnew\n```'), { codeBlockRenderer: node => {
    calls.push(node.value.trim())
    return '<pre>' + calls.length + '</pre>'
  } })
  expect(calls).toEqual(['old', 'new'])
  expect(html).toContain('&lt;pre&gt;1&lt;/pre&gt;')
  expect(html).toContain('<pre>2</pre>')
})

it('shows changes to authored IDs in endnotes without duplicating live identities', () => {
  const view = (id: string) => tree('see[^a]\n\n[^a]: [text]{#' + id + '}')
  const html = renderDiff(view('old'), view('new'))
  expect(html).toContain('<del class="carve-diff">')
  expect(html).toContain('<ins class="carve-diff">')
  expect(html).not.toContain('id="old"')
  expect(html).toContain('id="new"')
})
