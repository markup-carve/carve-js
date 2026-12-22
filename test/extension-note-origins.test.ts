import { expect, it } from 'vitest'
import { CarveRenderError, parseTree, render, renderWithDiagnostics } from '../src/api.ts'
import { renderDiff } from '../src/render-diff.ts'
import { box } from './extension-reference-fixture.ts'

const tree = (source: string) => parseTree(source).document

function refusal(write: () => string): CarveRenderError['diagnostics'] {
  try { write() } catch (error) {
    if (error instanceof CarveRenderError) return error.diagnostics
    throw error
  }
  throw new Error('Expected a strict render loss')
}

it.each(['`first`{=latex} `second`{=latex}', 'after {{ $s }}', 'after\n\n====== Title'])(
  'matches ordinary transformed strict losses for %s', source => {
    const ext = box(true)
    ext.documentTransform = { transform: view => {
      view.children = view.children.filter(node => node.type !== 'heading')
      view.children.push({ type: 'paragraph', children: [{ type: 'text', value: 'extra' }] })
      return view
    } }
    const options = { extensions: [ext], strictLosses: true, headingShift: 1, maxLosses: 1 }
    const losses = refusal(() => render(tree(source), options))
    expect(losses).toHaveLength(1)
    expect(losses[0]?.severity).toBe('error')
    expect(refusal(() => renderDiff(tree('before'), tree(source), options))).toEqual(losses)
  })

it('keeps public IDs in order when no renderer can change the pending reference', () => {
  const source = '::: footnotes\n:box[first]\n:::\n\n:box[last] :unknown[^[note]]'
  const { html } = renderWithDiagnostics(source, { extensions: [box(true)], renderers: {
    'test.box': { version: '1', render: (node, host) => ({
      type: 'text', value: host.nextId('test') + ' ' + host.plainText(node.children),
    }) },
  } })
  expect(html).toContain('test-1 first')
  expect(html).toContain('test-2 last')
})

it('compares authored inline source attributes even when block lines are enabled', () => {
  const view = (n: number) => tree('see[^a]\n\n[^a]: [x]{data-source-line=' + n + '}')
  const html = renderDiff(view(1), view(2), { sourceLines: true })
  expect(html).toContain('<del class="carve-diff">')
  expect(html).toContain('data-source-line="2"')
})
