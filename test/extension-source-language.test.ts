// C2-I-029, C2-X-024: the language of an attribute block moves to the extension that claims its host (carve#8434).
import { describe, expect, it } from 'vitest'
import type { Block, BlockExtensionNode, DocumentNode, InlineExtensionNode } from '../src/ast.ts'
import { detailsExtension, type ExtensionDefinition, parse, render, tabsExtensions, wikiExtension, writeWithDiagnostics } from '../src/index.ts'
import { colorSwatch, details, listTable, spoiler, wikilinks } from '../public/extensions.ts'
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
  // C2-X-023: the last two are no canonical content.
  for (const body of ['x\n\ny', '\\!', '{*x*}']) {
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
  const source = `{:fr #a}\n${FENCE}math\nx\n${FENCE}\n`
  const custom = (fallback: (node: Block) => Block[] | undefined): ExtensionDefinition => ({ ...mathBlock().extensions[0]!, name: 'ex.math',
    transform: (claim) => ({ type: 'block_extension', name: 'ex.math', version: '1', children: [],
      fallback: fallback(claim.node as Block) }) as BlockExtensionNode })

  it('gives the language once when the fallback is the claimed fence or a copy of it', () => {
    for (const fallback of [(node: Block) => [node], (node: Block) => [structuredClone(node)],
      (node: Block) => { const { attrs: _, ...bare } = node; return [bare as Block] }]) {
      expect(render(source, { extensions: [custom(fallback)] }).match(/lang="fr"/gu)).toHaveLength(1)
    }
  })

  it('gives the attributes once too (C2-X-024)', () => {
    const attributed = `{:fr #a lang=de}\n${FENCE}math\nx\n${FENCE}\n`
    for (const fallback of [(node: Block) => [node], (node: Block) => [structuredClone(node)]]) {
      const tree = parse(attributed, { extensions: [custom(fallback)], positions: false })
      expect(tree.children[0]).toMatchObject({ lang: 'fr', attrs: { id: 'a', keyValues: [['lang', 'de']] },
        fallback: [{ type: 'code_block', syntax: 'math', value: 'x\n' }] })
      expect((tree.children[0] as BlockExtensionNode).fallback[0]).not.toHaveProperty('attrs')
    }
  })

  it('gives the language once when a div keeps only the class of its name', () => {
    const box: ExtensionDefinition = { ...custom(() => []), name: 'ex.box', matcher: { form: 'div', name: 'box' }, transform: (claim) => {
      const { attrs: _, ...node } = claim.node as Block
      return { type: 'block_extension', name: 'ex.box', version: '1', children: [], fallback: [{ ...node, attrs: { classes: ['box'] } } as Block] }
    } }
    expect(render('{:fr #foo}\n::: box\nx\n:::\n', { extensions: [box] }).match(/lang="fr"/gu)).toHaveLength(1)
  })

  it('keeps a fallback that the transform gave other attributes', () => {
    const other = (node: Block): Block[] => [{ ...node, attrs: { id: 'b' } } as Block]
    const tree = parse(source, { extensions: [custom(other)], positions: false })
    expect((tree.children[0] as BlockExtensionNode).fallback[0]).toMatchObject({ attrs: { id: 'b' }, lang: 'fr' })
  })

  it('is refused with a fallback that has invalid attributes', () => {
    for (const attrs of [null, { classes: ['box'], other: 1 }]) {
      const tree = parse(`::: box\nx\n:::\n`, { positions: false, extensions: [{ ...custom((node) => [{ ...node, attrs } as unknown as Block]),
        matcher: { form: 'div', name: 'box' } }] })
      expect(tree.children[0]?.type).toBe('div')
    }
  })

  it('is refused without a fallback', () => {
    expect(parse(source, { extensions: [custom(() => undefined)], positions: false }).children[0]?.type).toBe('code_block')
  })
})

it('checks the attributes and the language of a block beside an unrelated matcher', () => {
  const block = (fields: Partial<BlockExtensionNode>): DocumentNode => ({ type: 'document', astVersion: '3.0',
    extensions: [{ name: 'ex.box', version: '1', required: false, slots: [] }],
    children: [{ type: 'block_extension', name: 'ex.box', version: '1', children: [], fallback: [{ type: 'paragraph', children: [{ type: 'text', value: 'q' }] }],
      source: { form: 'div', name: 'box', body: 'ok\n' }, ...fields }] })
  const codes = (fields: Partial<BlockExtensionNode>): string[] =>
    writeWithDiagnostics(block(fields), { extensions: tabsExtensions }).diagnostics.map(({ code }) => code)
  expect(codes({ attrs: { id: 'i', classes: ['k'] }, lang: 'fr' })).toEqual([])
  // C2-X-023, C2-W-117: a field that source cannot spell is lost alone.
  expect(codes({ attrs: { classes: ['foo bar'] } })).toEqual(['field-unspellable'])
  expect(codes({ lang: 'fr CA' })).toEqual(['field-unspellable'])
})

it('refuses an inline source that another matcher takes, but not one that loses its language (C2-X-049)', () => {
  const written = (name: string, fields: Partial<InlineExtensionNode>, extensions: readonly ExtensionDefinition[]) => {
    const node: InlineExtensionNode = { type: 'inline_extension', name: 'ex.own', version: '1', children: [],
      fallback: [{ type: 'text', value: 'q' }], source: { form: 'inline', name, body: 'x' }, ...fields }
    const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [node] }],
      extensions: [{ name: 'ex.own', version: '1', required: false, slots: [] }] }, { extensions })
    return [source, diagnostics.map(({ code }) => code)]
  }
  expect(written('wiki', {}, [wikiExtension])).toEqual(['q\n', ['structure-unspellable']])
  expect(written('wiki', {}, tabsExtensions)).toEqual([':wiki[x]\n', []])
  expect(written('own', { lang: 'fr CA' }, tabsExtensions)).toEqual([':own[x]\n', ['field-unspellable']])
  // C2-W-050: only the field with the line feed is lost.
  expect(written('own', { attrs: { keyValues: [['k', 'a\nb']] } }, tabsExtensions)).toEqual([':own[x]{k="a b"}\n', ['field-unspellable']])
})

it('leaves out the attributes of an inline source that it refuses', () => {
  const node: InlineExtensionNode = { type: 'inline_extension', name: 'ex.empty', version: '1', children: [], fallback: [],
    source: { form: 'inline', name: 'empty', body: '\\!' }, attrs: { id: 'g' } }
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', extensions: [{ name: 'ex.empty', version: '1', required: false, slots: [] }],
    children: [{ type: 'paragraph', children: [{ type: 'strong', children: [{ type: 'text', value: 'a' }] }, node] }] }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect([source, diagnostics.map(({ code }) => code)]).toEqual(['*a*\n', ['structure-unspellable']])
})

it.each([
  ['details', details(), '{:fr}\n::: details "T"\nx\n:::\n', '<details lang="fr">'],
  ['spoiler block', spoiler(), '{.k :fr}\n::: spoiler "T"\nx\n:::\n', '<details class="spoiler k" lang="fr">'],
  ['inline spoiler', spoiler(), ':spoiler[x]{:fr}\n', '<span class="spoiler" lang="fr">'],
  ['list table', listTable(), '{:fr}\n::: list-table\n- - a\n  - b\n:::\n', '<table lang="fr">'],
  ['wiki link', wikilinks(), ':wiki[x]{:fr}\n', '<a href="x" class="wikilink" lang="fr" data-wikilink="x">'],
  ['swatch', colorSwatch(), ':color[#fff]{:fr}\n', '<span class="swatch" lang="fr">'],
  ['swatch without a color', colorSwatch(), ':color[no color]{:fr}\n', '<span lang="fr">'],
])('writes the language on the element of the %s', (_name, bundle, source, element) => {
  expect(render(source, bundle)).toContain(element)
})
