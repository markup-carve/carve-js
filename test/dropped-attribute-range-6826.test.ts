// C2-W-138: the range of a dropped reserved attribute holds its key and value.
import { describe, expect, it } from 'vitest'
import { type ExtensionBundle, glossary, index, mermaid, spoiler } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/index.ts'
import { expectBuiltInputScansLinearly, perfIt } from './helpers/scaling.ts'

function dropped(source: string, bundles: readonly ExtensionBundle[]): string[] {
  const { diagnostics } = renderWithDiagnostics(source, {
    extensions: bundles.flatMap(({ extensions }) => extensions),
    renderers: Object.assign({}, ...bundles.map(({ renderers }) => renderers)) as ExtensionBundle['renderers'],
  })
  return diagnostics.filter(({ code }) => code === 'carrier-attribute-dropped')
    .map(({ range }) => range === undefined ? 'none' : `${range.startOffset} ${source.slice(range.startOffset, range.endOffset)}`)
    .sort((a, b) => parseInt(a) - parseInt(b))
}

describe('the range of a dropped attribute', () => {
  it.each([
    ['name in the content', ':spoiler[data-marker]{data-marker=x}', ['22 data-marker=x']],
    ['quoted value', ':spoiler[a]{data-marker="x"}', ['12 data-marker="x"']],
    ['escape in the value', '[a]{data-marker="a\\"b"}', ['4 data-marker="a\\"b"']],
    ['two names', ':spoiler[a]{data-marker=x data-carve-raw=y}', ['12 data-marker=x', '26 data-carve-raw=y']],
    ['the last value', '[a](u){data-marker=y data-marker=x}', ['21 data-marker=x']],
    ['equal attribute of a child', '[[a]{data-marker=x}]{data-marker=x}', ['5 data-marker=x', '21 data-marker=x']],
    ['equal text in code', '`{data-marker=x}`{data-marker=x}', ['18 data-marker=x']],
    ['attribute lines of a fence', '{.k data-marker=x}\n{#i}\n``` js\n{data-marker=x}\n```\n', ['4 data-marker=x']],
    ['opener of a fence', '``` js {data-marker=x}\n{data-marker=x}\n```\n', ['8 data-marker=x']],
    ['equal text in a title', '::: spoiler "t{data-marker=x}" {data-marker=x}\na\n:::\n', ['32 data-marker=x']],
    ['claimed fence', '{data-marker=x}\n``` mermaid\na\n```\n^ c {data-marker=x}\n', ['1 data-marker=x']],
    ['opener of a claimed fence', '{.k}\n``` mermaid {data-marker=x}\n{data-marker=x}\n```\n', ['18 data-marker=x']],
    ['literal text at the end of an open fence', '{data-marker=x}\n``` js\n{data-marker=x}', ['1 data-marker=x']],
    ['tooltip of a definition', '{data-marker=x}\n[r]: /url "{data-marker=x}"\n\n[x][r]\n', ['1 data-marker=x']],
    ['brace in a destination', '[a]({a=b){data-marker=x}', ['10 data-marker=x']],
    ['cell with an alignment', '|{> data-marker=x} a |\n', ['4 data-marker=x']],
    ['upper case', '[a]{Data-Marker=x}', ['4 Data-Marker=x']],
  ])('holds the key and value: %s', (_, source, expected) => {
    expect(dropped(source, [spoiler(), mermaid()])).toEqual(expected)
    // The index is a document transform, behind which the tree is rendered from its nodes.
    expect(dropped(source, [spoiler(), mermaid(), index(), glossary()])).toEqual(expected)
  })

  perfIt('scales linearly on many children with an equal attribute', () => {
    expectBuiltInputScansLinearly(source => { renderWithDiagnostics(source) },
      count => `{data-marker=x}\n${'[a]{data-marker=x} '.repeat(count)}\n`)
    expectBuiltInputScansLinearly(source => { renderWithDiagnostics(source) },
      count => `{data-marker=x}\n\`\`\` js\n${'{data-marker=x}'.repeat(count)}\n\`\`\`\n`)
  })
})

it('reports a reserved name above a footnote definition at the definition', () => {
  for (const reference of ['', '\n[^a]\n']) {
    const { diagnostics } = renderWithDiagnostics(`{data-marker=x}\n[^a]: note\n${reference}`)
    expect(diagnostics.map(({ code, path, range }) => [code, path, range?.startOffset, range?.endOffset]))
      .toEqual([['carrier-attribute-dropped', '/children/0', 1, 14]])
  }
})
