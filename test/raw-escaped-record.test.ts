import { expect, it } from 'vitest'
import { details } from '../public/extensions.ts'
import { RAW_ESCAPED, renderWithSettings } from '../src/api.ts'
import type { DocumentNode } from '../src/ast.ts'
import type { ExtensionRenderer, RenderOptions } from '../src/index.ts'
import { element, fragment } from '../src/extensions/output.ts'
import { readOptions } from '../src/options.ts'
import { box } from './extension-reference-fixture.ts'

const RAW = '`<b>x</b>`{=html}'
const ESCAPED = '&lt;b&gt;x&lt;/b&gt;'

function boxed(render: NonNullable<ExtensionRenderer['render']>): RenderOptions {
  return { extensions: [box(true)], renderers: { 'test.box': { version: '1', render } } }
}

function transformed(change: (blocks: DocumentNode['children']) => DocumentNode['children']): RenderOptions {
  return { extensions: [{ ...box(true), documentTransform: { transform: (view) => ({ ...view, children: change(view.children) }) } }] }
}

const failed = boxed(() => { throw new Error('test') })
const kept = boxed((node, host) => element('i', [], [host.inlines(node.type === 'inline_extension' ? node.children : [])]))
const dropped = boxed(() => element('i', [], []))

it.each<[string, string, RenderOptions, boolean]>([
  ['a slot that a renderer writes', `:box[${RAW}]`, kept, true],
  ['a slot that a renderer leaves out', `:box[${RAW}]`, dropped, false],
  ['a note whose reference a failed renderer removed', `a ^[b] :box[^[${RAW}]]`, failed, false],
  ['a note that a failed renderer removed from another note', `a[^n]\n\n[^n]: :box[[^m]]\n\n[^m]: ${RAW}`, failed, false],
  ['a note that a later note drops after it was written', `:box[[^m]] a[^n]\n\n[^m]: ${RAW}\n\n[^n]: :box[[^m]]`, failed, false],
  ['text before notes without raw HTML', `${RAW} ^[b] :box[^[c]]`, failed, true],
  ['text before a note placement without raw HTML', `${RAW} ^[b]\n\n::: footnotes "T"\nbody\n:::\n\n:box[^[c]]`, failed, true],
  ['a written note beside a failed renderer', `a ^[${RAW}] :box[^[b]]`, failed, true],
  ['the body of a note placement', `a ^[b]\n\n::: footnotes "T"\n${RAW}\n:::\n\n:box[^[c]]`, failed, true],
  ['the title of a note placement', `a ^[b]\n\n::: footnotes "${RAW}"\nbody\n:::\n\n:box[^[c]]`, failed, true],
  ['a document transform that changes nothing', `a\n\n${RAW}`, transformed((blocks) => blocks), true],
  ['a document transform that keeps it', `a\n\n${RAW}`, transformed((blocks) => blocks.slice(1)), true],
  ['a document transform that removes it', `a\n\n${RAW}`, transformed((blocks) => blocks.slice(0, 1)), false],
  ['a render that strictLosses refuses', `${RAW} \`y\`{=latex}`, { strictLosses: true }, false],
])('C2-H-052: records escaped raw HTML only where the output holds it: %s', (_name, source, options, expected) => {
  const result = renderWithSettings(source, readOptions(options, 'render'))
  expect(result.html.includes(ESCAPED)).toBe(expected)
  expect(RAW_ESCAPED.has(result)).toBe(expected)
  expect(Object.keys(result).sort()).toEqual(['diagnostics', 'html', 'suppressedDiagnostics'])
})

it('C2-H-052: drops the record of content a renderer wrote before it failed', () => {
  // The second slot recurses into the renderer of the same node, so the call fails after its first slot is written.
  const options = boxed((node, host) => fragment([
    host.inlines([{ type: 'raw_inline', format: 'html', value: '<b>x</b>' }]), host.inlines(node.type === 'inline_extension' ? [node] : []),
  ]))
  const result = renderWithSettings(':box[text]', readOptions(options, 'render'))
  expect(result.diagnostics.map((entry) => entry.code)).toContain('extension-renderer-failed')
  expect(result.html).not.toContain(ESCAPED)
  expect(RAW_ESCAPED.has(result)).toBe(false)
})

it('C2-H-052: drops the record of a placement body that is written again at another depth', () => {
  const extension = details().extensions.find((entry) => entry.name === 'carve.details')
  if (extension === undefined) throw new Error('Missing extension')
  const depths: number[] = []
  const options: RenderOptions = { extensions: [extension, box(true)], renderers: { ...failed.renderers, 'carve.details': {
    version: extension.version,
    render: (node, host) => {
      depths.push(host.blockDepth)
      const body = node.type === 'block_extension' && host.blockDepth === 0 ? node.fallback : []
      return element('details', [], [host.blocks(body)])
    },
  } } }
  const source = `::: footnotes\n:::: details\n${RAW}\n::::\n\n:box[^[a]]\n:::`
  const result = renderWithSettings(source, readOptions(options, 'render'))
  expect(depths).toEqual([0, 1])
  expect(result.html).not.toContain(ESCAPED)
  expect(RAW_ESCAPED.has(result)).toBe(false)
})
