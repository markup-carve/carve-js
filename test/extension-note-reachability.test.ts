import { expect, it } from 'vitest'
import { details, mermaid, tabs } from '../public/extensions.ts'
import { parseTree, renderWithDiagnostics } from '../src/api.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const failure = { version: '1', render: () => { throw new Error('test') } }
const failed = { extensions: [box(true)], renderers: { 'test.box': failure } }

it('writes an included placement body once at the expanded directive', () => {
  const tree = (word: string) => parseTree('{{ a }}\n\n' + word, {
    includes: () => ({ id: 'a', text: 'Hi ^[note]\n\n:::footnotes\n{#dup}\nbody\n:::' }),
  }).document
  const html = renderDiff(tree('old'), tree('new'))
  expect(html.match(/id="dup"/g)).toHaveLength(1)
  expect(html).toContain('</p>\n<section role="doc-endnotes"')
  expect(html.indexOf('doc-endnotes')).toBeLessThan(html.indexOf('carve-diff'))
})

it.each(['a', 'b'])('keeps the surviving occurrence with a duplicate authored ID for %s', key => {
  const source = ':box[[^a]{#foo}] [^' + key + ']{#foo}\n\n[^a]: A\n\n[^b]: B'
  const { html } = renderWithDiagnostics(source, failed)
  expect(html).toContain(key === 'a' ? 'id="fn1"' : 'id="fn2"')
  expect(html.match(/role="doc-backlink"/g)).toHaveLength(1)
  expect(html).toContain('href="#foo"')
})

it('discards the nested claimed fence caption when the enclosing claim fails', () => {
  const source = ':::details\n```mermaid\nx\n```\n^ See ^[a]\n:::'
  const { html } = renderWithDiagnostics(source, {
    extensions: [...details().extensions, ...mermaid().extensions], renderers: { 'carve.details': failure },
  })
  expect(html).toContain('See [^]')
  expect(html).not.toContain('doc-endnotes')
})

it('avoids callbacks and losses for a lower-numbered note discarded by a later note', () => {
  const source = ':box[[^b]] see[^c]\n\n[^b]: `x`{=latex}\n\n  ```\n  hidden\n  ```\n\n[^c]: :box[[^b]]'
  const calls: string[] = []
  const { html, diagnostics } = renderWithDiagnostics(source, {
    ...failed, strictLosses: true, allowLosses: ['extension-renderer-failed'],
    codeBlockRenderer: node => { calls.push(node.value); return null },
  })
  expect(diagnostics).toEqual([])
  expect(calls).toEqual([])
  expect(html).not.toContain('id="fn1"')
  expect(html).toContain('id="fn2"')
})

it('writes reachable code in number order even when a later note restores the path', () => {
  const source = ':box[[^a]] see[^b]\n\n[^a]: A\n\n  ```\n  first\n  ```\n\n[^b]: [^a]\n\n  ```\n  second\n  ```'
  const calls: string[] = []
  const { html } = renderWithDiagnostics(source, {
    ...failed, codeBlockRenderer: node => { calls.push(node.value.trim()); return null },
  })
  expect(calls).toEqual(['first', 'second'])
  expect(html.indexOf('id="fn1"')).toBeLessThan(html.indexOf('id="fn2"'))
})

it('skips a disconnected chain and its cycle after the first renderer fails', () => {
  const definitions = Array.from({ length: 1000 }, (_, i) => '[^n' + i + ']: [^n' + ((i + 1) % 1000) + ']')
  const source = 'see[^start]\n\n[^start]: :box[[^n0]]\n\n' + definitions.join('\n\n')
  const { html } = renderWithDiagnostics(source, failed)
  expect(html.match(/<li id="fn/g)).toHaveLength(1)
})

it('allocates tab IDs in output order when a later failed reference delays placement', () => {
  const source = 'see[^n]\n\n::: footnotes\n:::\n\n:::: tabs\n::: tab "Last"\nz\n:::\n::::\n\n:box[[^n]]' +
    '\n\n[^n]: hello\n\n  :::: tabs\n  ::: tab "First"\n  a\n  :::\n  ::::'
  const groups = tabs()
  const { html } = renderWithDiagnostics(source, {
    extensions: [...groups.extensions, ...failed.extensions], renderers: { ...groups.renderers, ...failed.renderers },
    idPrefix: 'p-',
  })
  expect(html).toContain('name="p-tabs-1" id="p-tabs-1-0" checked><label for="p-tabs-1-0">First')
  expect(html).toContain('name="p-tabs-2" id="p-tabs-2-0" checked><label for="p-tabs-2-0">Last')
})
