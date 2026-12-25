// C2-N-098, carve#8808
import { describe, expect, it } from 'vitest'
import { listTable } from '../extensions/blocks/list-table.ts'
import { parse } from '../src/api.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

const FILES: Record<string, string> = {
  b: 'b[^1]\n\n[^1]: note B\n',
  up: 'c[^1]\n',
  deep: 'd[^1]\n\n{{ b }}\n',
  both: 'b[^1]^[own]\n\n[^1]: note B[^2]\n\n[^1]: lost\n\n[^2]: second\n\n[^u]: unused[^1]\n',
  define: '{$s}: x[^1]\n\n[^1]: note B\n',
  heads: 'x[^1]\n\n[^1]: = N\n',
}

function tree(source: string): ReturnType<typeof parse> {
  return parse(source, { includes: ({ path }) => ({ id: path, text: FILES[path]! }), extensions: listTable().extensions })
}

describe('the labels of the notes in an export of a document with includes', () => {
  it.each([
    ['a later note', 'a[^1]\n\n[^1]: note A\n\n{{ b }}\n', 'a[^1]\n\nb[^1-2]\n\n[^1]: note A\n[^1-2]: note B\n'],
    ['the first reference in the included file', '{{ b }}\n\na[^1]\n\n[^1]: note A\n', 'b[^1]\n\na[^1-2]\n\n[^1]: note B\n[^1-2]: note A\n'],
    ['a file included twice', '{{ b }}\n\n{{ b }}\n', 'b[^1]\n\nb[^1-2]\n\n[^1]: note B\n[^1-2]: note B\n'],
    ['a note of the parent', 'a[^1]\n\n[^1]: note A\n\n{{ up }}\n', 'a[^1]\n\nc[^1]\n\n[^1]: note A\n'],
    ['a nested include', 'a[^1]\n\n[^1]: note A\n\n{{ deep }}\n', 'a[^1]\n\nd[^1]\n\nb[^1-2]\n\n[^1]: note A\n[^1-2]: note B\n'],
    ['a taken label', 'a[^1] x[^1-2]\n\n[^1]: note A\n\n[^1-2]: note X\n\n{{ b }}\n',
      'a[^1] x[^1-2]\n\nb[^1-3]\n\n[^1]: note A\n[^1-2]: note X\n[^1-3]: note B\n'],
    ['an unused note', 'a\n\n[^1]: note A\n\n{{ b }}\n', 'a\n\nb[^1]\n\n[^1-2]: note A\n[^1]: note B\n'],
    ['a reference with no note', 'p[^1]\n\n{{ b }}\n', 'p\\[^1\\]\n\nb[^1]\n\n[^1]: note B\n'],
    ['an include in a quote', '> {{ b }}\n\na[^1]\n\n[^1]: note A\n', '> b[^1]\n\na[^1-2]\n\n[^1]: note B\n[^1-2]: note A\n'],
    ['notes in notes', 'a[^1]\n\n[^1]: note A\n\n{{ both }}\n',
      'a[^1]\n\nb[^1-2][^3]\n\n[^1]: note A\n[^3]: own\n[^1-2]: note B[^2]\n[^2]: second\n[^u]: unused[^1-2]\n'],
    ['headings in notes', 'a[^1]\n\n{{ heads }}\n\n</#N> </#N-2>\n\n[^1]: = N\n',
      'a[^1]\n\nx[^1-2]\n\n[N](#n-1) [N](#n)\n\n[^1-2]: # N\n[^1]: # N\n'],
    ['a cell of a list table', '::: list-table "C[^1]"\n- - q[^1]\n  - {{ b }}\n:::\n\n[^1]: note A\n',
      '|  |  |\n| --- | --- |\n| q[^1] | b[^1-2] |\n\nC[^1]\n\n[^1-2]: note B\n[^1]: note A\n'],
    ['a snippet before the include of its definition', 'a[^1] {{ $s }}\n\n{{ define }}\n\n[^1]: note A\n',
      'a[^1] x[^1-2]\n\n[^1-2]: note B\n[^1]: note A\n'],
    ['a snippet in a cell of a list table', 'a[^1]\n\n::: list-table\n- - {{ $s }}\n  - q[^1]\n:::\n\n{{ define }}\n\n[^1]: note A\n',
      'a[^1]\n\n|  |  |\n| --- | --- |\n| x[^1-2] | q[^1] |\n\n[^1-2]: note B\n[^1]: note A\n'],
    ['an include in a used note', 'a[^1]\n\n[^1]: note A\n\n    {{ b }}\n',
      'a[^1]\n\n[^1]: note A\n\n    b[^1-2]\n[^1-2]: note B\n'],
    ['an include in an unused note', 'a\n\n[^1]: note A\n\n    {{ b }}\n\n[^z]: last\n\n{{ b }}\n',
      'a\n\nb[^1]\n\n[^1-2]: note A\n\n    b[^1-3]\n[^1-3]: note B\n[^z]: last\n[^1]: note B\n'],
    ['a snippet of an include in a duplicate', 'a[^1] {{ $s }}\n\n[^1]: note A\n\n[^1]: lost\n\n    {{ define }}\n',
      'a[^1] x[^1-2]\n\n[^1]: note A\n[^1-2]: note B\n'],
    ['an include in a duplicate', 'a[^1]\n\n{$s}: s\n\n[^1]: note A\n\n[^1]: lost\n\n    {{ b }}\n\n{{ $s }}\n',
      'a[^1]\n\ns\n\n[^1]: note A\n'],
  ])('Markdown: %s', (_, source, expected) => {
    expect(toMarkdown(tree(source)).output).toBe(expected)
  })

  it('gives a second 1-2 the label 1-2-2 and reports nothing', () => {
    FILES['two'] = 'b[^1-2]\n\n[^1-2]: note B\n'
    const { output, diagnostics } = toMarkdown(tree('a[^1-2]\n\n[^1-2]: note A\n\n{{ two }}\n'))
    expect(output).toBe('a[^1-2]\n\nb[^1-2-2]\n\n[^1-2]: note A\n[^1-2-2]: note B\n')
    expect(diagnostics).toEqual([])
  })

  it('writes the same labels as plain text and for a terminal', () => {
    const source = 'a[^1]\n\n[^1]: note A\n\n{{ b }}\n'
    expect(toPlainText(tree(source)).output).toBe('a[1]\n\nb[1-2]\n\n[^1]: note A\n[^1-2]: note B\n')
    expect(toAnsi(tree(source), { useColors: false }).output).toBe('a[1]\n\nb[1-2]\n\n[^1] note A\n[^1-2] note B\n')
    expect(toPlainText(tree('a[^1]\n\n[^1]: note A\n\n    {{ b }}\n')).output).toBe('a[1]\n\n[^1]: note A\n\nb[1-2]\n[^1-2]: note B\n')
    expect(toPlainText(tree('p[^1]\n\n{{ b }}\n')).output).toBe('p[^1]\n\nb[1]\n\n[^1]: note B\n')
  })
})
