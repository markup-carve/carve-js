import { describe, expect, it } from 'vitest'
import { citations, codeCallouts, codeGroup, colorSwatch, details, type ExtensionBundle, imgFence, listTable, spoiler, tabs,
  tocPlacement, wikilinks } from '../public/extensions.ts'
import { imgFenceRenderers } from '../extensions/index.ts'
import { type Block, type BlockExtensionNode, type DocumentNode, type Inline, type InlineExtensionNode, parse, type RenderOptions,
  renderWithDiagnostics } from '../src/index.ts'

const FENCE = '```'

function options(...bundles: ExtensionBundle[]): RenderOptions {
  return { extensions: bundles.flatMap((entry) => entry.extensions),
    renderers: Object.assign({}, ...bundles.map((entry) => entry.renderers)) as ExtensionBundle['renderers'] }
}

function document(node: Block, slots: string[]): DocumentNode {
  const name = node.type === 'block_extension' ? node.name : 'carve.colorSwatch'
  return { type: 'document', astVersion: '3.0', extensions: [{ name, version: '1', required: false, slots }], children: [node] }
}

function paragraph(value: string): Block {
  return { type: 'paragraph', children: [{ type: 'text', value }] }
}

/** The HTML of `source` with the direction `rtl` set on the first node that `find` accepts. */
function directed(source: string, bundle: ExtensionBundle, find: (node: { type: string, name?: string }) => boolean): string {
  const settings = options(bundle)
  const tree = parse(source, { extensions: bundle.extensions })
  const pending: unknown[] = [...tree.children]
  for (const value of pending) {
    if (value === null || typeof value !== 'object') continue
    if ('type' in value && typeof value.type === 'string' && find(value as { type: string })) {
      Reflect.set(value, 'dir', 'rtl')
      break
    }
    for (const [key, child] of Object.entries(value)) if (key !== 'fallback') pending.push(child)
  }
  const { html, diagnostics } = renderWithDiagnostics(tree, settings)
  expect(diagnostics.filter((entry) => entry.code.startsWith('extension-'))).toEqual([])
  return html
}

const named = (name: string) => (node: { type: string, name?: string }): boolean => node.name === name

describe('the direction of a supplied extension node (carve-js#6801)', () => {
  const swatch = (fields: Partial<InlineExtensionNode>): string => {
    const node: Inline = { type: 'inline_extension', name: 'carve.colorSwatch', version: '1', children: [],
      props: { value: 'nope' }, slots: { value: [{ type: 'text', value: 'nope' }] }, fallback: [{ type: 'text', value: 'nope' }],
      ...fields }
    return renderWithDiagnostics(document({ type: 'paragraph', children: [node] }, ['value']), options(colorSwatch())).html
  }

  it('is written on the fallback of a value that is no color, behind the language', () => {
    expect(swatch({ dir: 'rtl' })).toBe('<p><span dir="rtl">nope</span></p>')
    expect(swatch({ lang: 'de', dir: 'rtl' })).toBe('<p><span lang="de" dir="rtl">nope</span></p>')
  })

  it('replaces an authored pair', () => {
    expect(swatch({ dir: 'rtl', attrs: { keyValues: [['dir', 'ltr']] } })).toBe('<p><span dir="rtl">nope</span></p>')
  })

  it.each([
    ['color', ':color[red]', colorSwatch(), 'carve.colorSwatch', '<span class="swatch" dir="rtl">'],
    ['color with contrast', ':color[#f00]{contrast=""}', colorSwatch(), 'carve.colorSwatch', '<span class="swatch-label" dir="rtl"'],
    ['wiki', ':wiki[P]', wikilinks(), 'carve.wiki', '<a href="p" class="wikilink" dir="rtl" data-wikilink="P">'],
    ['cite', ':cite[a]\n\n::: references\n:: a\n: A.\n:::', citations(), 'carve.cite', '<span class="citation" dir="rtl">'],
    ['inline spoiler', ':spoiler[a]', spoiler(), 'carve.spoiler', '<span class="spoiler" dir="rtl">'],
    ['spoiler', '::: spoiler\na\n:::', spoiler(), 'carve.spoilerBlock', '<details class="spoiler" dir="rtl">'],
    ['details', '::: details\na\n:::', details(), 'carve.details', '<details dir="rtl">'],
    ['list-table', '::: list-table\n- - a\n:::', listTable(), 'carve.listTable', '<table dir="rtl">'],
    ['tab', ':::: tabs\n::: tab "T"\na\n:::\n::::', tabs(), 'carve.tab', '<div class="tab-panel" role="group" aria-label="T" dir="rtl">'],
    ['inline image', `{inline}\n${FENCE}img\n<svg xmlns="http://www.w3.org/2000/svg"></svg>\n${FENCE}`, imgFence({ allowInline: true }),
      'carve.imgFence.img', '<svg dir="rtl"'],
  ])('is written by the renderer of %s', (_label, source, bundle, name, tag) => {
    expect(directed(source, bundle, named(name))).toContain(tag)
  })

  it.each([
    ['{inline dir=rtl aria-label="Set dir=rtl"}', '<svg dir="rtl" xmlns="http://www.w3.org/2000/svg" aria-label="Set dir=rtl" width="4"/>'],
    ['{inline aria-label="Set width=9"}', '<svg xmlns="http://www.w3.org/2000/svg" aria-label="Set width=9" width="4"/>'],
    ['{inline width=9}', '<svg xmlns="http://www.w3.org/2000/svg" width="9"/>'],
  ])('does not read a quoted value of an inline image as attributes: %s', (block, html) => {
    const source = `${block}\n${FENCE}img\n<svg xmlns="http://www.w3.org/2000/svg" width="4"></svg>\n${FENCE}\n`
    expect(renderWithDiagnostics(source, options(imgFence({ allowInline: true }))).html).toBe(html)
  })

  it('is written on a cell of a list-table', () => {
    const cell = (node: { type: string }): boolean => {
      const children: unknown = Reflect.get(node, 'children')
      return node.type === 'list_item' && Array.isArray(children) && (children[0] as Block | undefined)?.type === 'paragraph'
    }
    expect(directed('::: list-table\n- - a\n:::', listTable(), cell)).toContain('<td dir="rtl">a</td>')
  })

  it('is kept by a transform that replaces the node', () => {
    const code = (node: { type: string }): boolean => node.type === 'code_block'
    expect(directed(`${FENCE}php\na // <1>\n${FENCE}`, codeCallouts(), code)).toContain('<pre dir="rtl">')
    expect(directed(`::: code-group\n${FENCE}php\na\n${FENCE}\n:::`, codeGroup(), code)).toContain('<pre dir="rtl">')
    expect(directed('::: toc\n:::\n\n# A', tocPlacement(), (node) => node.type === 'directive')).toContain('<nav class="toc" dir="rtl"')
  })
})

describe('the language of a node that a renderer replaces', () => {
  it('stands on a table of contents and on a citation', () => {
    expect(renderWithDiagnostics('{:fr}\n::: toc\n:::\n\n# A\n', options(tocPlacement())).html).toContain('<nav class="toc" lang="fr"')
    expect(renderWithDiagnostics(':cite[a]{:fr}\n\n::: references\n:: a\n: A.\n:::\n', options(citations())).html)
      .toContain('<span class="citation" lang="fr">')
  })
})

describe('a fallback that a standard renderer chooses keeps the attributes of its node (carve#8630)', () => {
  const settings = options(wikilinks(), citations(), colorSwatch())

  it.each([
    [':wiki[|x]{.k}', '<p><span class="k">x</span></p>'],
    [':wiki[|x]{:fr}', '<p><span lang="fr">x</span></p>'],
    [':wiki[|x]', '<p>x</p>'],
    [':cite[a]{.k}', '<p><span class="k">a</span></p>'],
    [':cite[a]{:fr}', '<p><span lang="fr">a</span></p>'],
    [':cite[a]{locator="p. 4"}', '<p><span locator="p. 4">a</span></p>'],
    [':cite[a]', '<p>a</p>'],
    [':color[nope]{#i .k a=b}', '<p><span id="i" class="k" a="b">nope</span></p>'],
  ])('%s', (source, html) => {
    expect(renderWithDiagnostics(source, settings)).toMatchObject({ html, diagnostics: [] })
    expect(renderWithDiagnostics(source, { ...settings, mode: 'static' }).html).toBe(html)
    expect(renderWithDiagnostics(source, { ...settings, renderers: {} }).html).toBe(html)
  })

  const table = (fields: Partial<BlockExtensionNode>): Block => ({ type: 'block_extension', name: 'carve.listTable', version: '1',
    children: [], slots: { rows: [paragraph('r')] }, fallback: [paragraph('a')], ...fields })

  it('writes a list-table it cannot lay out in a div, at the depth of the node', () => {
    const render = (node: Block): string => renderWithDiagnostics(document(node, ['rows', 'caption']), options(listTable())).html
    expect(render(table({ attrs: { classes: ['k'] }, lang: 'fr' }))).toBe('<div class="k" lang="fr">\n  <p>a</p>\n</div>')
    expect(render(table({}))).toBe('<p>a</p>')
    const nested = document({ type: 'block_quote', children: [table({ lang: 'fr' }), paragraph('b')] }, ['rows', 'caption'])
    nested.extensions = [{ name: 'carve.listTable', version: '1', required: false, slots: ['rows', 'caption'] }]
    expect(renderWithDiagnostics(nested, options(listTable())).html)
      .toBe('<blockquote>\n  <div lang="fr">\n    <p>a</p>\n  </div>\n  <p>b</p>\n</blockquote>')
  })

  it('writes a refused image fence like the fence without a renderer', () => {
    const extensions = imgFence().extensions
    const source = `{.k}\n${FENCE}img\nno\n${FENCE}\n`
    const html = '<div class="k">\n  <pre><code class="language-img">no\n</code></pre>\n</div>'
    expect(renderWithDiagnostics(source, { extensions, renderers: imgFenceRenderers }).html).toBe(html)
    expect(renderWithDiagnostics(source, { extensions }).html).toBe(html)
  })
})
