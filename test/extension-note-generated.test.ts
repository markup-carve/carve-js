import { expect, it } from 'vitest'
import { details, mermaid, spoiler, tabs } from '../public/extensions.ts'
import { CarveRenderError, parseTree, renderWithDiagnostics } from '../src/api.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const tree = (source: string) => parseTree(source).document

it('refuses a transformed diff even when the report cannot retain a loss', () => {
  const ext = box(true)
  ext.documentTransform = { transform: view => view }
  expect(() => renderDiff(tree('before'), tree('`x`{=latex}'),
    { strictLosses: true, maxLosses: 0, extensions: [ext] })).toThrow(CarveRenderError)
})

it('resolves the nested fallback that the endnote writer actually emits', () => {
  const { html } = renderWithDiagnostics(':::details\n{{ a }}\n:::', {
    extensions: [...details().extensions, ...spoiler().extensions], renderers: details().renderers,
    includes: () => ({ id: 'a', text: 'hello[^a]\n\n[^a]: :spoiler[[^b]]\n\n[^b]: body' }),
  })
  expect(html).toContain('id="fnref2" href="#fn2"')
  expect(html).toContain('href="#fnref2"')
})

it('keeps the final tab IDs without replacing a note just because its group moved', () => {
  const group = ':::: tabs\n::: tab "One"\nbody\n:::\n::::'
  const note = 'see[^n]\n\n[^n]: hello\n\n  ' + group.replaceAll('\n', '\n  ')
  const bundle = tabs()
  const view = (input: string) => parseTree(input, { extensions: bundle.extensions }).document
  const html = renderDiff(view(note), view(group + '\n\n' + note), bundle)
  expect(html).toContain('for="tabs-2-0"')
  expect(html.match(/role="doc-endnotes"/g)).toHaveLength(1)
})

it('retains authored source lines inside raw HTML blocks in notes', () => {
  const view = (n: number) => tree('see[^a]\n\n[^a]: hello\n\n  ```=html\n  <p data-source-line="' + n + '">test</p>\n  ```')
  const html = renderDiff(view(1), view(2), { rawHtml: true, sourceLines: true })
  expect(html).toContain('<del class="carve-diff">')
  expect(html).toContain('<p data-source-line="2">test</p>')
})

it('leaves a host-written fence caption outside the pending renderer dependencies', () => {
  const source = '::: footnotes\n:box[first]\n:::\n\n:box[last]\n\n```mermaid\nx\n```\n^ cap ^[note]'
  const { html } = renderWithDiagnostics(source, { extensions: [...mermaid().extensions, box(true)],
    renderers: { ...mermaid().renderers, 'test.box': { version: '1', render: (node, host) => ({
      type: 'text', value: host.nextId('test') + ' ' + host.plainText(node.children),
    }) } } })
  expect(html).toContain('test-1 first')
  expect(html).toContain('test-2 last')
})

it.each([true, false])('omits empty standalone highlights and their markers, insertion %s', insert => {
  const a = tree('text')
  const b = tree('text\n\n```\nx\n```')
  let calls = 0
  const html = renderDiff(insert ? a : b, insert ? b : a, { codeBlockRenderer: () => { calls++; return '' } })
  expect(html).toBe('<p>text</p>')
  expect(calls).toBe(1)
})
