import { describe, expect, it } from 'vitest'
import { type IncludeResolver, parse, write, writeWithDiagnostics } from '../src/index.ts'
import { tabsExtensions } from '../src/extensions/tabs.ts'
import { flatten } from '../src/flatten.ts'
import type { BlockExtensionNode } from '../src/ast.ts'

const files: Record<string, string> = {
  'c.crv': '::: a\nx\n:::\n', 'deep.crv': ':::: o\n::: i\nx\n:::\n::::\n', 'outer.crv': '::: n\n{{ deep.crv }}\n:::\n',
  'code.crv': '````\n```\n````\n', 'quote.crv': '> ::: a\n> x\n> :::\n',
}
const resolver: IncludeResolver = ({ path }) => Object.hasOwn(files, path) ? { text: files[path]!, id: path } : { error: 'not-found' }
const includes = { resolver, file: 'main.crv' }
const TABS = ':::: tabs\n::: tab "A"\n{{ c.crv }}\n:::\n::::\n'

describe('the colon run around an expanded include (C2-W-039, C2-N-080, C2-N-081)', () => {
  it.each([
    ['a div', '::: a\n{{ c.crv }}\n:::\n'],
    ['an admonition', '::: note\n{{ c.crv }}\n:::\n'],
    ['a figure group', '::: figure-group\n{{ c.crv }}\n:::\n'],
    ['a class-form tabs block', TABS],
    ['two levels of divs', ':::: a\n::: b\n{{ deep.crv }}\n:::\n::::\n'],
    ['a nested include', '::: a\n{{ outer.crv }}\n:::\n'],
    ['a quote in a div', '::: a\n> {{ c.crv }}\n:::\n'],
    ['a div in a quote', '> ::: a\n> {{ c.crv }}\n> :::\n'],
    ['an item in a div', '::: a\n- {{ deep.crv }}\n:::\n'],
    ['a div in an item', '- ::: a\n  {{ c.crv }}\n  :::\n'],
    ['a description in a div', '::: a\n:: t\n: {{ deep.crv }}\n:::\n'],
    ['a footnote with a div', 'x[^n]\n\n[^n]: ::: a\n  {{ c.crv }}\n  :::\n'],
    ['a fence in the file', '::: a\n{{ code.crv }}\n:::\n'],
    ['a fence beside the include', '::: a\n{{ code.crv }}\n\n```\ny\n```\n:::\n'],
    ['a quoted div in the file', '::: a\n{{ quote.crv }}\n:::\n'],
    ['an included code block', '::: a\n{{ deep.crv @code }}\n:::\n'],
    ['a div beside the include', ':::: a\n{{ deep.crv }}\n\n::: b\ny\n:::\n::::\n'],
  ])('is the same as around the directive: %s', (_name, source) => {
    const plain = parse(source)
    const expanded = parse(source, { includes })
    expect(JSON.stringify(expanded)).toContain('"file"')
    const result = writeWithDiagnostics(expanded)
    expect(result).toEqual(writeWithDiagnostics(plain))
    expect(result).toEqual({ source, diagnostics: [] })
  })

  it('records the same body of a claimed div, and writes the source back with and without the extension', () => {
    const extensions = tabsExtensions
    for (const source of [TABS, '::::: tabs\n:::: tab "A"\n::: b\n{{ deep.crv }}\n:::\n::::\n:::::\n']) {
      const expanded = parse(source, { includes, extensions })
      const [tabs] = expanded.children as BlockExtensionNode[]
      expect(tabs!.source!.body).toBe(source.split('\n').slice(1, -2).join('\n') + '\n')
      expect(tabs!.source).toEqual((parse(source, { extensions }).children[0] as BlockExtensionNode).source)
      expect(write(expanded, { extensions })).toBe(source)
      expect(writeWithDiagnostics(expanded)).toEqual({ source, diagnostics: [] })
    }
  })

  it('counts the included divs in flatten, which writes them (C2-T-047)', () => {
    expect(flatten(parse('::: a\n{{ c.crv }}\n:::\n', { includes })))
      .toEqual({ source: ':::: a\n::: a\nx\n:::\n::::\n', same: true })
  })
})
