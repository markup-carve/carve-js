import { expect, it } from 'vitest'
import { spoiler, tabs } from '../public/extensions.ts'
import { parseTree, renderWithDiagnostics } from '../src/api.ts'
import type { ExtensionDefinition, ExtensionRenderer } from '../src/extensions/types.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const tree = (source: string) => parseTree(source).document

it.each(['', ' ^[live]'])('keeps included headings open across a placement with %s', ref => {
  const view = (word: string) => parseTree(word + '\n\n{{ a }}', {
    includes: () => ({ id: 'a', text: '= Heading\n\nFirst' + ref + '\n\n:::footnotes\nbody\n:::\n\nlast' }),
  }).document
  const html = renderDiff(view('old'), view('new'))
  expect(html).toContain('\n  <p>last</p>\n</section>')
  expect(html.match(/<section id="heading">/gi)).toHaveLength(1)
})

it('preserves the first loss of an independent block before a dependent block', () => {
  const source = '::: footnotes\n:::\n\n`first`{=latex}\n\n:spoiler[^[:spoiler[abc]] [last](javascript:x)]'
  const out = renderWithDiagnostics(source, { ...spoiler(), maxLosses: 1 })
  expect(out.diagnostics.map(d => d.code)).toEqual(['raw-format-dropped'])
})

it('reserves earlier controls before public IDs even when the placed note contains a renderer', () => {
  const source = '::: footnotes\n:::\n\n::::tabs\n:::tab "first"\na\n:::\n::::\n\n:box[later ^[:spoiler[abc]]]'
  const { html } = renderWithDiagnostics(source, { extensions: [...tabs().extensions, ...spoiler().extensions, box(true)],
    renderers: { ...tabs().renderers, ...spoiler().renderers, 'test.box': { version: '1', render: (node, host) => ({
      type: 'fragment', children: [{ type: 'text', value: host.nextId('test') + ' ' }, host.inlines(node.children)],
    }) } } })
  expect(html).toContain('for="tabs-1-0">first')
  expect(html).toContain('test-2 later')
})

it('reuses the highlighted output of an authored captioned fence across deletion passes', () => {
  let calls = 0
  const html = renderDiff(tree('see ^[a]\n\n```\nx\n```\n^ caption'), tree('changed'), {
    codeBlockRenderer: () => '<pre>' + ++calls + '</pre>',
  })
  expect(calls).toBe(1)
  expect(html).toContain('&lt;pre&gt;1&lt;/pre&gt;')
})

it.each(['old', 'new'])('distinguishes two emissions of the same block for %s content', word => {
  const ext: ExtensionDefinition = { ...box(true), matcher: { form: 'div', name: 'box' },
    transform: c => c.form === 'div' ? { type: 'block_extension', name: 'test.box', version: '1',
      children: c.body, fallback: c.body } : null }
  const renderer: ExtensionRenderer = { version: '1', render: (node, host) => host.blocks([...node.children, ...node.children]) }
  const view = (text: string) => parseTree(':::box\n```\nx\n```\n:::\n\n' + text, { extensions: [ext] }).document
  let calls = 0
  const html = renderDiff(view('old'), view(word), { extensions: [ext], renderers: { 'test.box': renderer },
    codeBlockRenderer: () => '<pre>' + ++calls + '</pre>' })
  expect(html).toContain('<pre>1</pre>\n<pre>2</pre>')
  if (word === 'old') expect(calls).toBe(2)
})
