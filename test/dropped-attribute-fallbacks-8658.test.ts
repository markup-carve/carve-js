// C2-X-035, C2-H-017: an attribute that the renderer drops keeps the element around the content (carve#8658).
import { describe, expect, it } from 'vitest'
import { colorSwatch, type ExtensionBundle, index, mermaid, wikilinks } from '../public/extensions.ts'
import { type Attrs, type BlockExtensionNode, type DocumentNode, type InlineExtensionNode, renderWithDiagnostics } from '../src/index.ts'

const EXTENSIONS = [{ name: 'acme.box', version: '1', required: false, slots: [] }]
const BASE = { name: 'acme.box', version: '1', children: [] }

function rendered(node: BlockExtensionNode | InlineExtensionNode): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', extensions: EXTENSIONS,
    children: [node.type === 'block_extension' ? node : { type: 'paragraph', children: [node] }] }
  const { html, diagnostics } = renderWithDiagnostics(document)
  return [html, diagnostics.map(({ code }) => code).sort()]
}

const BUNDLES: readonly ExtensionBundle[] = [mermaid(), index()]
const OPTIONS = {
  extensions: BUNDLES.flatMap(({ extensions }) => extensions),
  renderers: Object.assign({}, ...BUNDLES.map(({ renderers }) => renderers)) as ExtensionBundle['renderers'],
}
const FALLBACK = 'extension-fallback-rendered'

describe('the fallback of an extension without a renderer', () => {
  it.each<[Attrs | undefined, string | null, string[]]>([
    [{ keyValues: [['onclick', 'x']] }, '', [FALLBACK]],
    [{ keyValues: [['formaction', '/x']] }, '', [FALLBACK]],
    [{ keyValues: [['data-marker', 'x']] }, '', ['carrier-attribute-dropped', FALLBACK]],
    [{ keyValues: [['title', 'shell: x']] }, ' title=""', [FALLBACK]],
    [{ classes: ['k'], keyValues: [['onclick', 'x']] }, ' class="k"', [FALLBACK]],
    [undefined, null, [FALLBACK]],
  ])('with %j', (attrs, tag, codes) => {
    const fields = attrs === undefined ? {} : { attrs }
    const block = rendered({ type: 'block_extension', ...BASE, ...fields,
      fallback: [{ type: 'paragraph', children: [{ type: 'text', value: 'd' }] }] })
    const inline = rendered({ type: 'inline_extension', ...BASE, ...fields, fallback: [{ type: 'text', value: 'i' }] })
    expect([block[0].trimEnd(), block[1]]).toEqual([tag === null ? '<p>d</p>' : `<div${tag}>\n  <p>d</p>\n</div>`, codes])
    expect([inline[0].trimEnd(), inline[1]]).toEqual([tag === null ? '<p>i</p>' : `<p><span${tag}>i</span></p>`, codes])
  })
})

it.each([
  [':nosym:{onclick=x}', '<p><span>:nosym:</span></p>'],
  [':nosym:', '<p>:nosym:</p>'],
  ['!`lit`{onclick=x}', '<p><span>lit</span></p>'],
  ['!`lit`{data-marker=x}', '<p><span>lit</span></p>'],
  ['!`lit`', '<p>lit</p>'],
])('C2-H-101, C2-I-018: %s', (source, html) => {
  expect(renderWithDiagnostics(source).html.trimEnd()).toBe(html)
})

it.each(['onclick', 'data-marker'])('C2-X-057: a wiki node without a target keeps its span with %s', (key) => {
  const { extensions, renderers } = wikilinks()
  expect(renderWithDiagnostics(`:wiki[|x]{${key}=x}`, { extensions, renderers }).html.trimEnd()).toBe('<p><span>x</span></p>')
})

it.each([
  [':color[no]{onclick=x}', '<p><span>no</span></p>'],
  [':color[no]{.k onclick=x}', '<p><span class="k">no</span></p>'],
  [':color[no]', '<p>no</p>'],
])('C2-X-074: the value that is no color in %s', (source, html) => {
  expect(renderWithDiagnostics(source, colorSwatch()).html.trimEnd()).toBe(html)
})

it.each([
  ':index[a]', ':index[a *b* :i[c]]', ':index[a]{.k :fr}', ':index[a]{onclick=x}', ':index[]', '*:index[a]*', ':b[:index[a]]',
])('C2-N-091: %s in a snippet reads in the caption of a claimed fence as one written there (carve#8661)', (entry) => {
  const caption = (source: string): string | undefined =>
    /<figcaption>.*<\/figcaption>/u.exec(renderWithDiagnostics(source, OPTIONS).html)?.[0]
  const fence = '```mermaid\ngraph\n```\n^ Cap '
  const written = caption(`${fence}${entry} z\n`)
  expect(written).toContain('class="ext-index')
  expect(caption(`{$s}: ${entry}\n\n${fence}{{ $s }} z\n`)).toBe(written)
})

it('C2-X-022: leaves out the slot of another extension with an empty fallback', () => {
  const box: InlineExtensionNode = { type: 'inline_extension', ...BASE, attrs: { classes: ['c'] }, fallback: [],
    slots: { hidden: [{ type: 'text', value: 'x' }] }, source: { form: 'inline', name: 'box', body: 'x' } }
  const document: DocumentNode = { type: 'document', astVersion: '3.0',
    extensions: [{ name: 'acme.box', version: '1', required: false, slots: ['hidden'] }],
    children: [
      { type: 'snippet_definition', name: 's', children: [box] },
      { type: 'block_extension', ...BASE,
        fallback: [{ type: 'paragraph', children: [{ type: 'snippet_use', name: 's', mode: 'inline' }] }] },
    ] }
  expect(renderWithDiagnostics(document).html.trimEnd()).toBe('<p><span class="c"></span></p>')
})
