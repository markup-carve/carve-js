import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { render, renderWithDocumentTransforms, standardTabsRenderer, tabsExtensions,
  type DocumentNode, type RenderOptions } from '../src/index.ts'
import { prefixAttribute } from '../src/html-attributes.ts'
import { abc, chart, codeCallouts, codeGroup, colorSwatch, d2, details, graphviz, imgFence, imgFenceExtensions,
  imgFenceRenderers, listTable, mathBlock, mermaid, plantuml, spoiler, vegaLite, wavedrom, wikilinks } from '../public/extensions.ts'
import { createImgFence } from '../extensions/blocks/img-fence.ts'

interface PrefixCase {
  id: string
  input?: string
  tree?: DocumentNode
  options: { idPrefix: string; extensions?: string[]; renderers?: Record<string, unknown> }
  before: { html: string }
  expected: { html: string }
}

const cases = (JSON.parse(readFileSync(new URL('../data/conformance/id-prefix.json', import.meta.url), 'utf8')) as
  { cases: PrefixCase[] }).cases

function optionsOf(entry: PrefixCase, prefix: string | undefined): RenderOptions {
  const options: RenderOptions = {}
  if (prefix !== undefined) options.idPrefix = prefix
  if (entry.options.extensions?.includes('carve.tabs') === true) {
    options.extensions = tabsExtensions
    const aria = typeof entry.options.renderers?.['carve.tabs'] === 'object'
    options.renderers = { 'carve.tabs': aria ? standardTabsRenderer({ mode: 'aria' }) : standardTabsRenderer() }
  }
  if (entry.options.extensions?.includes('carve.imgFence.img') === true) {
    options.extensions = imgFenceExtensions
    options.renderers = imgFenceRenderers
  }
  return options
}

describe('C2-H-223 staged idPrefix cases', () => {
  for (const entry of cases) {
    it(`${entry.id}: prefixes the emitted HTML`, () => {
      expect(render(entry.tree ?? entry.input ?? '', optionsOf(entry, entry.options.idPrefix))).toBe(entry.expected.html)
    })
    it(`${entry.id}: preserves default output`, () => {
      expect(render(entry.tree ?? entry.input ?? '', optionsOf(entry, undefined))).toBe(entry.before.html)
    })
  }

  it('maps every id-reference token while preserving whitespace and unrelated values', () => {
    for (const name of ['aria-describedby', 'aria-labelledby', 'aria-controls', 'aria-owns', 'aria-activedescendant',
      'aria-details', 'aria-errormessage', 'aria-flowto', 'for', 'headers', 'list', 'form', 'itemref']) {
      expect(prefixAttribute('u-', name, 'a\t b\n c')).toBe('u-a\t u-b\n u-c')
      expect(prefixAttribute('u-', name, '')).toBe('')
    }
    expect(prefixAttribute('u-', 'href', '#target')).toBe('#u-target')
    expect(prefixAttribute('u-', 'href', '#')).toBe('#')
    expect(prefixAttribute('u-', 'href', 'other.crv#target')).toBe('other.crv#target')
    expect(prefixAttribute('u-', 'name', 'chosen', 'p')).toBe('chosen')
    for (const element of ['a', 'img', 'form', 'embed', 'iframe', 'object']) {
      expect(prefixAttribute('u-', 'name', 'chosen', element)).toBe('u-chosen')
    }
  })

  it('refuses unsafe prefix values before rendering', () => {
    for (const idPrefix of ['a b', 'a%', 'a/', 'a\n', 'é', 5, null]) {
      expect(() => render('= H\n', { idPrefix } as RenderOptions)).toThrow(/idPrefix/)
    }
  })

  it('leaves trusted raw HTML unmodified', () => {
    const input = '```=html\n<a id="raw" href="#raw">x</a>\n```\n'
    expect(render(input, { idPrefix: 'u-', rawHtml: true })).toContain('<a id="raw" href="#raw">x</a>')
  })

  it('keeps inline SVG references aligned with its unmodified internal ids', () => {
    const source = '{inline aria-labelledby=title}\n```img\n<svg><title id="title">Label</title></svg>\n```\n'
    const bundle = createImgFence({ allowInline: true })
    const html = render(source, { extensions: bundle.extensions, renderers: bundle.renderers, idPrefix: 'u-' })
    expect(html).toContain('aria-labelledby="title"')
    expect(html).toContain('<title id="title">Label</title>')
  })

  it('prefixes generated code-group controls in CSS and ARIA modes', () => {
    const source = '::: code-group\n```js [Install]\nnpm i\n```\n:::\n'
    for (const mode of ['css', 'aria'] as const) {
      const bundle = codeGroup({ mode })
      const html = render(source, { extensions: bundle.extensions, renderers: bundle.renderers, idPrefix: 'u-' })
      expect(html).toContain('id="u-codegroup-1-tab-1"')
      if (mode === 'css') {
        expect(html).toContain('name="u-codegroup-1"')
        expect(html).toContain('for="u-codegroup-1-tab-1"')
      } else {
        expect(html).toContain('aria-controls="u-codegroup-1-panel-1"')
        expect(html).toContain('aria-labelledby="u-codegroup-1-tab-1"')
      }
    }
  })

  it('prefixes the authored name on either standard image fence alias', () => {
    for (const language of ['img', 'image']) {
      const source = `{name=cookie #image}\n\`\`\`${language}\n<svg><rect/></svg>\n\`\`\`\n`
      const bundle = imgFence()
      const html = render(source, { ...bundle, idPrefix: 'u-' })
      expect(html).toContain('id="u-image" name="u-cookie"')
    }
  })

  it('keeps references into an opt-in inline SVG paired with their payload IDs', () => {
    const source = '{inline #root aria-labelledby=title}\n```img\n<svg><title id="title">Label</title></svg>\n```\n'
    const html = render(source, { ...createImgFence({ allowInline: true }), idPrefix: 'u-' })
    expect(html).toContain('id="root" aria-labelledby="title"')
    expect(html).toContain('<title id="title">Label</title>')
  })

  it.each([
    ['mermaid', '{#one aria-labelledby=ref}\n```mermaid\nx\n```\n', mermaid()],
    ['d2', '{#one aria-labelledby=ref}\n```d2\nx\n```\n', d2()],
    ['graphviz', '{#one aria-labelledby=ref}\n```dot\nx\n```\n', graphviz()],
    ['wavedrom', '{#one aria-labelledby=ref}\n```wavedrom\nx\n```\n', wavedrom()],
    ['abc', '{#one aria-labelledby=ref}\n```abc\nx\n```\n', abc()],
    ['plantuml', '{#one aria-labelledby=ref}\n```plantuml\nx\n```\n', plantuml()],
    ['vega-lite', '{#one aria-labelledby=ref}\n```vega-lite\n{}\n```\n', vegaLite()],
    ['chart', '{#one aria-labelledby=ref}\n```chart\n{}\n```\n', chart()],
    ['math block', '{#one aria-labelledby=ref}\n```math\nx\n```\n', mathBlock()],
    ['details', '{#one aria-labelledby=ref}\n::: details\nx\n:::\n', details()],
    ['spoiler', '{#one aria-labelledby=ref}\n::: spoiler\nx\n:::\n', spoiler()],
    ['list table', '{#one aria-labelledby=ref}\n::: list-table\n- - x\n  - y\n:::\n', listTable()],
    ['color swatch', ':color[#f00]{#one aria-labelledby=ref}\n', colorSwatch()],
    ['wikilink', ':wiki[#target]{#one aria-labelledby=ref name=cookie}\n', wikilinks()],
  ])('prefixes authored identifiers in the %s standard extension', (_name, source, bundle) => {
    const html = render(source, { ...bundle, idPrefix: 'u-' })
    expect(html).toContain('id="u-one"')
    expect(html).toContain('aria-labelledby="u-ref"')
    if (_name === 'wikilink') {
      expect(html).toContain('name="u-cookie"')
      expect(html).toContain('href="#u-target"')
    }
  })

  it('prefixes authored identifiers in code callouts', () => {
    const bundle = codeCallouts()
    const source = '{#one aria-labelledby=ref}\n```js\nx <1>\n```\n'
    const html = renderWithDocumentTransforms(source, bundle.transforms ?? [],
      { extensions: bundle.extensions, renderers: bundle.renderers, idPrefix: 'u-' }).html
    expect(html).toContain('id="u-one"')
    expect(html).toContain('aria-labelledby="u-ref"')
  })
})
