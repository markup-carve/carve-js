// C2-H-116: a standard renderer drops an authored reserved name and reports it at the node that carries it (carve-js#6820).
import { expect, it } from 'vitest'
import { renderWithDiagnostics } from '../public/index.ts'
import {
  citations, codeGroup, colorSwatch, details, type ExtensionBundle, glossary, imgFence, listTable, mathBlock, spoiler, tabs, wikilinks,
} from '../public/extensions.ts'

const RED = '<span class="swatch"><span class="swatch-chip" style="background-color:red"></span> red</span>'

function losses(source: string, bundle: ExtensionBundle): { html: string, dropped: (string | undefined)[], ranges: unknown[] } {
  const { html, diagnostics } = renderWithDiagnostics(source, bundle)
  const found = diagnostics.filter(({ code }) => code === 'carrier-attribute-dropped')
  return { html, dropped: found.map(({ path }) => path), ranges: found.map(({ range }) => range) }
}

it.each<[string, ExtensionBundle, string, string]>([
  ['color', colorSwatch(), ':color[red]{data-marker=x}\n', `<p>${RED}</p>`],
  ['color, in another case', colorSwatch(), ':color[red]{DATA-Marker=x}\n', `<p>${RED}</p>`],
  ['inline spoiler', spoiler(), ':spoiler[a]{data-marker=x}\n', '<p><span class="spoiler">a</span></p>'],
  ['wiki', wikilinks(), ':wiki[P|x]{data-marker=x}\n', '<p><a href="p" class="wikilink" data-wikilink="P">x</a></p>'],
])('drops and reports a reserved name on %s', (_, bundle, source, html) => {
  const from = source.indexOf('{') + 1
  expect(losses(source, bundle)).toEqual({ html, dropped: ['/children/0/children/0'],
    ranges: [{ startOffset: from, endOffset: source.indexOf('}') }] })
})

it.each<[string, ExtensionBundle, string]>([
  ['spoiler block', spoiler(), '::: spoiler "T"\na\n:::'],
  ['details', details(), '::: details "T"\na\n:::'],
  ['list-table', listTable(), '::: list-table\n- - a\n  - b\n:::'],
  ['inline SVG', imgFence({ allowInline: true }), '``` svg-img\n<svg xmlns="http://www.w3.org/2000/svg"/>\n```'],
  ['tabs', tabs(), ':::: tabs\n::: tab "A"\na\n:::\n::::'],
  ['code group', codeGroup(), ':::: code-group\n``` js [a]\na\n```\n::::'],
  ['math block', mathBlock(), '``` math\na\n```'],
])('drops and reports a reserved name on %s', (_, bundle, source) => {
  const { html, dropped, ranges } = losses(`{inline data-marker=x data-carve-raw=y}\n${source}\n`, bundle)
  expect(html).not.toMatch(/data-marker|data-carve-raw/)
  expect(dropped).toEqual(['/children/0', '/children/0'])
  expect(ranges[0]).toEqual({ startOffset: 8, endOffset: 21 })
})

it.each<[string, ExtensionBundle, string]>([
  ['term', glossary(), ':term[a]{data-marker=x}\n'],
  ['cite', citations(), ':cite[a]{data-marker=x}\n\n::: references\n:: a\n: b\n:::\n'],
])('reports a reserved name on %s at its node', (_, bundle, source) => {
  expect(losses(source, bundle).dropped).toEqual(['/children/0/children/0'])
})
