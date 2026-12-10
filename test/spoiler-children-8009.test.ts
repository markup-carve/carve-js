// carve#8009 (ruled option 1): `carve.spoiler` holds its content in `children` and a copy in its fallback (C2-X-064).
import { describe, expect, it } from 'vitest'
import { decodeTree, lint, parse, render } from '../public/index.ts'
import { details, spoiler, withExtensions } from '../public/extensions.ts'
import { tabsExtensions, tabsRenderer } from '../src/extensions/tabs.ts'

const bundle = withExtensions(spoiler(), details())
const extensions = [...bundle.extensions, ...tabsExtensions]
const renderers = { ...bundle.renderers, 'carve.tabs': tabsRenderer }
const LINK = '<span class="spoiler">hi <a href="/url">k</a></span>'

function spoilerSpans(html: string): string[] {
  return html.match(/<span class="spoiler">.*?<\/span><\/span>|<span class="spoiler">.*?<\/span>/g) ?? []
}

describe('inline spoiler content in children (carve#8009)', () => {
  it('fills children and the fallback with the same content', () => {
    const doc = parse('A :spoiler[x *y*] b.\n', { extensions })
    const node = (doc.children[0] as { children: unknown[] }).children[1] as { children: unknown, fallback: unknown }
    expect(node.children).toEqual(node.fallback)
    expect(node.children).toHaveLength(2)
  })

  for (const [name, source] of [
    ['top level', 'A :spoiler[hi [k]] b.\n\n[k]: /url\n'],
    ['inside a tab slot', ':::: tabs\n::: tab "One [k]"\n:spoiler[hi [k]]\n:::\n::::\n\n[k]: /url\n'],
    ['inside a details body', '::: details "D"\n:spoiler[hi [k]]\n:::\n\n[k]: /url\n'],
    ['in a footnote', 'x[^1]\n\n[^1]: :spoiler[hi [k]]\n\n[k]: /url\n'],
    ['in a table cell', '|= a |\n| :spoiler[hi [k]] |\n\n[k]: /url\n'],
  ] as const) {
    it(`writes the reference link ${name} from source, a parsed tree and a decoded tree`, () => {
      const doc = parse(source, { extensions })
      const decoded = decodeTree(JSON.stringify(doc), undefined, extensions)
      for (const input of [source, doc, decoded]) {
        expect(spoilerSpans(render(input as never, { extensions, renderers }))).toEqual([LINK])
      }
    })
  }

  it('gives the heading id the text of its children (C2-H-143)', () => {
    expect(render('= T :spoiler[hi]\n', { extensions, renderers })).toContain('<section id="T-hi">')
  })

  it('reports a finding in its content once, not once per view (carve-js#6494)', () => {
    for (const source of [':spoiler[**bold**]\n', '::: details "T"\n**bold**\n:::\n',
      ':::: tabs\n::: tab "A"\n**bold**\n:::\n::::\n']) {
      const codes = lint(source, { extensions }).map((entry) => entry.code)
      expect(codes, source).toEqual(['markdown-strong-double-star'])
    }
  })
})
