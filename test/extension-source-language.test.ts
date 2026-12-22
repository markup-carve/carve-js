// C2-I-029, C2-X-024: the language of an attribute block moves to the extension that claims its host (carve#8434).
import { describe, expect, it } from 'vitest'
import type { Block, BlockExtensionNode, DocumentNode, InlineExtensionNode } from '../src/ast.ts'
import { detailsExtension, type ExtensionDefinition, parse, render, tabsExtensions, wikiExtension, writeWithDiagnostics } from '../src/index.ts'
import { fencedRender } from '../src/extensions/standard/fenced-render.ts'
import { mathBlock } from '../src/extensions/standard/math-block.ts'

const FENCE = '`'.repeat(3)

function claimed(source: string, written: string, extensions: readonly ExtensionDefinition[]): BlockExtensionNode | InlineExtensionNode {
  const tree = parse(source, { extensions, positions: false })
  for (const options of [{ extensions }, undefined]) {
    expect(writeWithDiagnostics(tree, options)).toEqual({ source: written, diagnostics: [] })
  }
  const first = tree.children[0]
  const node = first?.type === 'paragraph' ? first.children[0] : first
  if (node?.type !== 'block_extension' && node?.type !== 'inline_extension') throw new Error('no extension')
  return node
}

describe.each(['', 'fr'])('language %j', (lang) => {
  const block = `{:${lang}}`

  it('stays on a claimed fence and its figure', () => {
    const { extensions } = mathBlock()
    const source = `${block}\n${FENCE}math\n${FENCE}\n^ x\n`
    const node = claimed(source, source, extensions)
    expect(node.lang).toBe(lang)
    expect(node.fallback?.[0]).not.toHaveProperty('lang')
    expect(render(source, { extensions })).toBe(
      `<figure lang="${lang}">\n  <pre><code class="language-math"></code></pre>\n  <figcaption>x</figcaption>\n</figure>`)
    const diagram = `${block}\n${FENCE}mermaid\na\n${FENCE}\n`
    expect(claimed(diagram, diagram, fencedRender({ language: 'mermaid' }).extensions).lang).toBe(lang)
  })

  it('stays on a claimed inline extension', () => {
    expect(claimed(`:wiki[x]${block}`, `:wiki[x]${block}\n`, [wikiExtension]).lang).toBe(lang)
  })

  it('stays on a claimed div and on each tab', () => {
    expect(claimed(`${block}\n:::details\n:::`, `${block}\n::: details\n\n:::\n`, [detailsExtension]).lang).toBe(lang)
    const source = `${block}\n:::: tabs\n${block}\n::: tab "A"\na\n:::\n::::\n`
    const tabs = claimed(source, source, tabsExtensions)
    expect([tabs.lang, tabs.slots?.['tabs']?.[0]?.lang]).toEqual([lang, lang])
  })
})

it('writes the source of an extension beside an unrelated matcher (carve#8460)', () => {
  const extension = (node: DocumentNode['children'][number]): DocumentNode => ({ type: 'document', astVersion: '3.0',
    children: [node], extensions: [{ name: 'ex.empty', version: '1', required: false, slots: [] }] })
  const inline = (body: string): DocumentNode => extension({ type: 'paragraph', children: [{ type: 'inline_extension',
    name: 'ex.empty', version: '1', children: [], fallback: [], source: { form: 'inline', name: 'empty', body } }] })
  const block = extension({ type: 'block_extension', name: 'ex.empty', version: '1', children: [], fallback: [],
    source: { form: 'div', name: 'empty', body: 'ok\n' } })
  const options = { extensions: tabsExtensions }
  expect(writeWithDiagnostics(inline('ok'), options)).toEqual({ source: ':empty[ok]\n', diagnostics: [] })
  expect(writeWithDiagnostics(block, options)).toEqual({ source: '::: empty\nok\n:::\n', diagnostics: [] })
  for (const body of ['\\!', '{*x*}']) {
    expect(writeWithDiagnostics(inline(body)).diagnostics.map(({ code }) => code)).toEqual(['structure-unspellable'])
  }
  // C2-X-023: the last three are no canonical content.
  for (const body of ['x\n\ny', '\\!', '{*x*}', ' a']) {
    expect(writeWithDiagnostics(inline(body), options).diagnostics.map(({ code }) => code)).toEqual(['structure-unspellable'])
  }
})

it('refuses a source with a field that its form does not read back (C2-X-023)', () => {
  const fallback = [{ type: 'paragraph' as const, children: [{ type: 'text' as const, value: 'q' }] }]
  const block = (source: BlockExtensionNode['source']): BlockExtensionNode =>
    ({ type: 'block_extension', name: 'ex.empty', version: '1', children: [], fallback, ...(source === undefined ? {} : { source }) })
  const inline: InlineExtensionNode = { type: 'inline_extension', name: 'ex.empty', version: '1', children: [],
    fallback: [{ type: 'text', value: 'q' }], source: { form: 'inline', name: 'empty', body: 'ok', title: 'T' } }
  const hosts: DocumentNode['children'] = [
    block({ form: 'fence', name: 'empty', body: 'ok\n', title: 'x\ny' }),
    block({ form: 'fence', name: 'empty', body: 'ok\n', groupLabel: 'x\ny' }),
    block({ form: 'div', name: 'empty', body: 'ok\n', groupLabel: 'x\ny' }),
    block({ form: 'div', name: 'empty', body: 'ok\n', title: 'x\ny' }),
    block({ form: 'div', name: 'empty', body: 'ok' }),
    { type: 'paragraph', children: [inline] },
  ]
  for (const host of hosts) for (const options of [undefined, { extensions: tabsExtensions }]) {
    const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [host],
      extensions: [{ name: 'ex.empty', version: '1', required: false, slots: [] }] }
    const { source, diagnostics } = writeWithDiagnostics(tree, options)
    expect([source, diagnostics.map(({ code }) => code)]).toEqual(['q\n', ['structure-unspellable']])
  }
})

describe('a transform of its own', () => {
  const source = `{:fr}\n${FENCE}math\nx\n${FENCE}\n`
  const custom = (fallback: (node: Block) => Block[] | undefined): ExtensionDefinition => ({ ...mathBlock().extensions[0]!, name: 'ex.math',
    transform: (claim) => ({ type: 'block_extension', name: 'ex.math', version: '1', children: [],
      fallback: fallback(claim.node as Block) }) as BlockExtensionNode })

  it('gives the language once when the fallback is the claimed fence or a copy of it', () => {
    for (const fallback of [(node: Block) => [node], (node: Block) => [structuredClone(node)]]) {
      expect(render(source, { extensions: [custom(fallback)] }).match(/lang="fr"/gu)).toHaveLength(1)
    }
  })

  it('is refused without a fallback', () => {
    expect(parse(source, { extensions: [custom(() => undefined)], positions: false }).children[0]?.type).toBe('code_block')
  })
})
