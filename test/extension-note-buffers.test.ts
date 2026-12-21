import { expect, it, vi } from 'vitest'
import { details, spoiler, tabs } from '../public/extensions.ts'
import { parseTree, renderWithDiagnostics } from '../src/api.ts'
import type { Block, TableNode } from '../src/ast.ts'
import { withSnippetLimits } from '../src/harness-limits.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const failure = { version: '1', render: () => { throw new Error('test') } }
const options = { extensions: [...spoiler().extensions, box(true)], renderers: { ...spoiler().renderers, 'test.box': failure } }

it.each([['after {{ $s }}', 'snippet-unresolved'], ['after\n\n====== Title', 'heading-shift-above-6']] as const)(
  'keeps %s losses across a transform that removes their origin', (source, code) => {
    const ext = box(true)
    ext.documentTransform = { transform: view => {
      view.children = view.children.filter(node => node.type !== 'heading')
      view.children.push({ type: 'paragraph', children: [{ type: 'text', value: 'extra' }] })
      return view
    } }
    const before = parseTree('before').document
    const after = parseTree(source).document
    const settings = { headingShift: 1, strictLosses: true, extensions: [ext] }
    expect(() => renderDiff(before, after, settings)).toThrow(code)
    expect(renderDiff(before, after, { ...settings, allowLosses: [code] })).toContain('extra')
  })

it('allocates IDs in order inside a placement when only the last group has a note', () => {
  const group = (name: string, text: string) => ':::: tabs\n::::: tab "' + name + '"\n' + text + '\n:::::\n::::'
  const source = ['::: footnotes', group('First', 'a'), group('Second', 'b ^[note]'), ':::'].join('\n\n')
  const { html } = renderWithDiagnostics(source, tabs())
  expect(html).toContain('for="tabs-1-0">First')
  expect(html).toContain('for="tabs-2-0">Second')
})

function replaceCell(table: TableNode, blocks: Block[]): void {
  const row = table.children.find(n => n.type === 'table_body')?.children[0]
  if (row?.type !== 'table_row' || !row.children[0]) throw new Error('Missing first cell')
  row.children[0].children = blocks
}

it('shares discarded references with the writer of a block cell', () => {
  const settings = { extensions: details().extensions, renderers: { 'carve.details': failure } }
  const doc = parseTree(':::details\n^[lost]\n:::\n\n| abc |', { extensions: settings.extensions, positions: false }).document
  const block = doc.children.shift()
  const table = doc.children[0]
  if (table?.type !== 'table' || block?.type !== 'block_extension') throw new Error('Missing input')
  replaceCell(table, [block])
  const { html } = renderWithDiagnostics(doc, settings)
  expect(html).toContain('<p>[^]</p>')
  expect(html).not.toContain('doc-endnotes')
})

it('preserves independent cell line starts in an ordinary directive after cancellation', () => {
  const render = (note: string) => {
    const source = ':::footnotes\n| abc | :spoiler[:box[' + note + ']] |\n:::'
    const doc = parseTree(source, { extensions: options.extensions, positions: false }).document
    const directive = doc.children[0]
    const table = directive?.type === 'directive' ? directive.children[0] : undefined
    if (table?.type !== 'table') throw new Error('Missing table')
    replaceCell(table, parseTree('one\n\ntwo', { positions: false }).document.children.filter(n => n.type === 'paragraph'))
    return renderWithDiagnostics(doc, options).html
  }
  expect(render('^[lost]')).toBe(render('standin').replace('standin', '[^]'))
})

it('finalizes the body depth and labels after a nested title failure', () => {
  const source = '::: footnotes ":spoiler[:box[^[lost]]]"\nbody\n:::\n\n::: note "Tip"\nbody\n:::'
  const ordinary = renderWithDiagnostics(source.replace('^[lost]', 'standin'), options).html
  expect(renderWithDiagnostics(source, options).html).toBe(ordinary.replace('standin', '[^]'))
})

it('charges degraded captions at their final position after the placement', () => {
  const source = '{#a}\n= Title\n\n::: footnotes\nfirst </#a>\n:::\n\n:::details\n{{ b @code }}\n^ second </#a>\n\n^[note]\n:::'
  const result = withSnippetLimits({ derivedTextBytes: 5 }, () => renderWithDiagnostics(source, details()))
  expect(result.html).toContain('first <a href="#a">Title</a>')
  expect(result.html).toContain('<p>second a</p>')
  expect(result.diagnostics.find(d => d.code === 'derived-text-budget')?.path).toContain('/children/2/slots/body/0/caption')
})

it('supports placement in a browser context without a crypto global', () => {
  vi.stubGlobal('crypto', undefined)
  try {
    const { html } = renderWithDiagnostics('::: footnotes\n:spoiler[^[text]]\n:::', spoiler())
    expect(html).toContain('role="doc-endnotes"')
    expect(html).toContain('href="#fnref1"')
  } finally { vi.unstubAllGlobals() }
})
