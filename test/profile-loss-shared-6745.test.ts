// C2-H-205 and C2-X-036: one loss for each written copy of a repeated extension, in the order of the output.
import { expect, it } from 'vitest'
import type { Block, DocumentNode, Inline, InlineExtensionNode } from '../src/ast.ts'
import { toMarkdown, toPlainText } from '../src/export/index.ts'
import type { ExtensionRenderer } from '../src/extensions/types.ts'
import type { RenderOptions } from '../src/index.ts'
import { renderWithDiagnostics } from '../public/index.ts'

const DEGRADED = 'profile-construct-degraded'
const DENIED = 'destination-denied'

const raw = (value = '<b>'): Inline => ({ type: 'raw_inline', format: 'html', value })
const text = (value: string): Inline => ({ type: 'text', value })
const denied = (): Inline => ({ type: 'image', src: 'javascript:x', alt: 'i' })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const extension = (name: string, children: Inline[], fallback: Inline[]): InlineExtensionNode =>
  ({ type: 'inline_extension', name, version: '1', children, fallback })
const documentOf = (...children: DocumentNode['children']): DocumentNode => ({
  type: 'document', astVersion: '3.0', children,
  extensions: ['x.in', 'x.out'].map((name) => ({ name, version: '1', required: false, slots: [] })),
})
const written: ExtensionRenderer = { version: '1', render: (node, host) => host.inlines(node.children as Inline[]) }

const run = (source: string | DocumentNode, options: RenderOptions, inner: ExtensionRenderer): string[] =>
  renderWithDiagnostics(source, { profile: 'article', renderers: { 'x.in': inner }, ...options }).diagnostics
    .map(({ code, path }) => `${code} ${path ?? ''}`)

const codes = (losses: string[]): string[] => losses.map((loss) => loss.split(' ')[0]!)

/**
 * The losses of a tree that the caller supplies, which the render copies, and the codes for the tree of a transform,
 * where a repeated node stays one object with one path.
 */
const losses = (document: () => DocumentNode, inner: () => ExtensionRenderer = () => written): string[][] => [
  run(document(), {}, inner()),
  codes(run('', { extensions: [{ name: 'x.make', version: '1', props: {}, slots: {}, documentTransform: { transform: document } }] }, inner())),
]
const both = (expected: string[]): string[][] => [expected, codes(expected)]

it('reports a shared extension behind one whose fallback stands for it', () => {
  const shared = extension('x.in', [raw()], [text('f')])
  expect(losses(() => documentOf(paragraph(extension('x.out', [shared], [text('o')]), shared)))).toEqual(both([
    'extension-fallback-rendered /children/0/children/0', `${DEGRADED} /children/0/children/1/children/0`,
  ]))
})

it('reports each copy that a renderer cloned from a shared extension', () => {
  const shared = extension('x.in', [raw()], [text('f')])
  const cloned: ExtensionRenderer = { version: '1', render: (node, host) => host.inlines(structuredClone(node.children as Inline[])) }
  expect(losses(() => documentOf(paragraph(shared, shared)), () => cloned)).toEqual(both([
    `${DEGRADED} /children/0/children/0/children/0`, `${DEGRADED} /children/0/children/1/children/0`,
  ]))
})

it('names the copies of nested extensions from the outer call to the inner one', () => {
  const shared = extension('x.out', [extension('x.in', [raw()], [text('f')])], [text('o')])
  const cloned: ExtensionRenderer = { version: '1', render: (node, host) => host.inlines(structuredClone(node.children as Inline[])) }
  const transform = (): DocumentNode => documentOf(paragraph(shared, shared))
  const extensions = [{ name: 'x.make', version: '1', props: {}, slots: {}, documentTransform: { transform } }]
  for (const inner of [written, cloned]) {
    expect(codes(run('', { extensions, renderers: { 'x.out': cloned, 'x.in': inner } }, inner))).toEqual([DEGRADED, DEGRADED])
  }
})

it.each([
  [0, [`${DEGRADED} /children/1/children/0/children/0`, `${DENIED} /children/1/children/1/src`]],
  [1, [`${DENIED} /children/1/children/1/src`, `${DEGRADED} /children/0/children/0/children/0/children/0`]],
])('follows call %i of the renderer that wrote the content of an extension shared with a note', (call, expected) => {
  const shared = extension('x.in', [raw()], [text('f')])
  const once = (): ExtensionRenderer => {
    let calls = 0
    return { version: '1', render: (node, host) => host.inlines(calls++ === call ? node.children as Inline[] : [text('other')]) }
  }
  const note: DocumentNode['children'][number] = { type: 'footnote', namespace: 'footnote', key: 'n', children: [paragraph(shared)] }
  expect(losses(() => documentOf(note, paragraph(shared, denied(), { type: 'footnote_ref', namespace: 'footnote', key: 'n' })), once))
    .toEqual(both(expected))
})

it('puts the loss in a note behind the ones around its reference where children and fallback share nodes', () => {
  const nodes = [raw('<1>'), { type: 'inline_footnote', children: [raw('<n>')] } as Inline, raw('<2>')]
  expect(losses(() => documentOf(paragraph(extension('x.in', nodes, nodes), denied())))).toEqual(both([
    `${DEGRADED} /children/0/children/0/children/0`, `${DEGRADED} /children/0/children/0/children/2`,
    `${DENIED} /children/0/children/1/src`, `${DEGRADED} /children/0/children/0/children/1/children/0`,
  ]))
})

it('reports nothing in a long description that an export leaves out (carve-js#6745)', () => {
  const described = (...longDescription: Block[]): Inline => ({ type: 'image', src: 'u', alt: 'a', longDescription })
  const document = documentOf(paragraph(described(paragraph(raw(), denied(), described(paragraph(raw())))), raw()))
  for (const write of [toMarkdown, toPlainText]) {
    expect(write(document, { profile: 'article' }).diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/1'])
  }
})
