import { expect, it } from 'vitest'
import { details, spoiler, tabs } from '../public/extensions.ts'
import { parseTree, renderWithDiagnostics } from '../src/api.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const tree = (source: string) => parseTree(source).document

it('invokes a stateful highlighter once for a deleted fence when old notes are compared', () => {
  let calls = 0
  const html = renderDiff(tree('old ^[note]\n\n```\nx\n```'), tree('new'), {
    codeBlockRenderer: () => '<pre>' + ++calls + '</pre>',
  })
  expect(calls).toBe(1)
  expect(html).toContain('&lt;pre&gt;1&lt;/pre&gt;')
})

it('compares moved placement content without treating source annotations as changes', () => {
  const source = 'see ^[live]\n\n:::footnotes\nbody\n:::'
  const html = renderDiff(tree(source), tree('extra\n\n' + source), { sourceLines: true })
  expect(html.match(/>body<\/p>/g)).toHaveLength(1)
  expect(html).toContain('data-source-line="6">body</p>')
  expect(html).not.toContain('<del class="carve-diff">')
})

it('aligns paragraphs inside corresponding placement bodies', () => {
  const before = 'see ^[live]\n\n:::footnotes\nunchanged\n\nsame old\n:::'
  const html = renderDiff(tree(before), tree(before.replace('old', 'new')))
  expect(html.match(/unchanged/g)).toHaveLength(1)
  expect(html).toContain('same <del class="carve-diff">old</del><ins class="carve-diff">new</ins>')
})

it('keeps the mixed standard and custom allocator in source order across a pending placement', () => {
  const source = '::: footnotes\n:::\n\n::::tabs\n:::tab "first"\na\n:::\n::::\n\n:box[later ^[ok]]'
  const { html } = renderWithDiagnostics(source, { extensions: [...tabs().extensions, box(true)],
    renderers: { ...tabs().renderers, 'test.box': { version: '1', render: (node, host) => ({
      type: 'fragment', children: [{ type: 'text', value: host.nextId('test') + ' ' }, host.inlines(node.children)],
    }) } } })
  expect(html).toContain('for="tabs-1-0">first')
  expect(html).toContain('test-2 later')
})

it('caps losses in output order even with a delayed placement and a dependent suffix', () => {
  const source = '::: footnotes\n`first`{=latex}\n:::\n\n:spoiler[^[hello] [last](javascript:x)]'
  const result = renderWithDiagnostics(source, { ...spoiler(), maxLosses: 1 })
  expect(result.diagnostics.map(d => d.code)).toEqual(['raw-format-dropped'])
  expect(result.suppressedDiagnostics).toBe(1)
})

it('captures unresolved caption spelling before restoring the active view', () => {
  const source = '= Title\n\n::: footnotes\n:::\n\n:::box\n{{ a @code }}\n^ Look </#Title>\n\n^[note]\n:::'
  const ext: ExtensionDefinition = { ...box(true), matcher: { form: 'div', name: 'box' },
    transform: c => c.form === 'div' ? { type: 'block_extension', name: 'test.box', version: '1',
      children: c.body, fallback: c.body } : null }
  const { html } = renderWithDiagnostics(source, { extensions: [ext],
    renderers: { 'test.box': { version: '1', render: () => { throw new Error('test') } } } })
  expect(html).toContain('Look &lt;/#Title&gt;')
})

it('omits a comment-only degraded caption even when a note follows', () => {
  const source = '::: footnotes\n:::\n\n:::details\n{{ a @code }}\n^ {% hidden %}\n\n^[note]\n:::'
  const { html } = renderWithDiagnostics(source, details())
  expect(html).toContain('<p>{{ a @code }}</p>')
  expect(html).not.toContain('<p></p>')
})
