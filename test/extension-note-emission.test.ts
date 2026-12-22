import { expect, it } from 'vitest'
import { codeGroup, spoiler, tabs } from '../public/extensions.ts'
import { parseTree, renderWithDiagnostics } from '../src/api.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const tree = (source: string) => parseTree(source).document

it.each(['> ', '  '])('anchors the same highlighted fence inside an edited container %s', prefix => {
  const view = (word: string) => tree((prefix === '  ' ? '- ' : prefix) + word + '\n' +
    ['', '```', 'x', '```'].map(line => (prefix + line).trimEnd()).join('\n'))
  const plain = renderDiff(view('before'), view('after'))
  expect(plain).toContain('<pre>')
  expect(renderDiff(view('before'), view('after'), { codeBlockRenderer: () => null })).toBe(plain)
})

it('compares copies of selected code panels by their content', () => {
  const group = codeGroup()
  const view = (text: string) => parseTree(':::code-group\n{selected=true}\n```js\nx\n```\n:::\n\n' + text, { extensions: group.extensions }).document
  const plain = renderDiff(view('before'), view('after'), group)
  expect(renderDiff(view('before'), view('after'), { ...group, codeBlockRenderer: () => null })).toBe(plain)
})

it('preserves visible text that resembles a source annotation', () => {
  const view = (n: number) => tree('see[^a]\n\n[^a]: `data data-source-line="' + n + '"`')
  expect(renderDiff(view(1), view(2))).toContain('<del class="carve-diff">')
})

it('preserves indentation around highlighted replacements below a heading', () => {
  const view = (text: string) => tree('= Heading\n\n```\n' + text + '\n```')
  expect(renderDiff(view('a'), view('b'), { codeBlockRenderer: () => null })).toBe(renderDiff(view('a'), view('b')))
})

it('charges a deferred reference before a later raw loss in the same suffix', () => {
  const source = '{#a}\n= ' + 'A'.repeat(10000) + '\n\n:::footnotes\n:::\n\n' +
    Array<string>(101).fill('</#a>').join(' ') + '\n\n`lost`{=latex}\n\n:spoiler[^[note]]'
  const out = renderWithDiagnostics(source, { ...spoiler(), maxLosses: 1 })
  expect(out.diagnostics.map(d => d.code)).toEqual(['derived-text-budget'])
})

it('caps diagnostics in emitted note order after a failed direct reference', () => {
  const source = ':box[[^a]] see[^b]\n\n[^a]: `x`{=latex}\n\n[^b]: [^a] `y`{=other}'
  const out = renderWithDiagnostics(source, { extensions: [box(true)], allowLosses: ['extension-renderer-failed'],
    maxLosses: 1, renderers: { 'test.box': { version: '1', render: () => { throw new Error('test') } } } })
  expect(out.diagnostics[0]?.message).toContain('"latex"')
  expect(out.suppressedDiagnostics).toBe(1)
})

it('numbers controls in an earlier placed note before a group followed by a public ID request', () => {
  const source = 'see[^n]\n\n::: footnotes\n:::\n\n:::: tabs\n::: tab "Last"\nz\n:::\n::::\n\n:box[[^n]]' +
    '\n\n[^n]: hello\n\n  :::: tabs\n  ::: tab "First"\n  a\n  :::\n  ::::'
  const { html } = renderWithDiagnostics(source, { extensions: [...tabs().extensions, box(true)],
    renderers: { ...tabs().renderers, 'test.box': { version: '1', render: (node, host) => ({
      type: 'fragment', children: [{ type: 'text', value: host.nextId('test') }, host.inlines(node.children)],
    }) } } })
  expect(html).toContain('for="tabs-1-0">First')
  expect(html).toContain('for="tabs-2-0">Last')
})
