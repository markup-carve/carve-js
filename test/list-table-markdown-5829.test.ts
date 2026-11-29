// Port of 0.1.17 test/a-table-whose-cells-hold-blocks-imports-as-a-list-table.test.ts.
import { describe, expect, it } from 'vitest'
import { listTable } from '../extensions/blocks/list-table.ts'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string =>
  toMarkdown(parse(source, { extensions: listTable().extensions })).output

describe('list-table Markdown export (carve-js#5829)', () => {
  it('keeps column alignment and headers', () => {
    expect(markdown('{aligns="right" header-cols=1}\n::: list-table\n- - a\n  -{header} b\n:::'))
      .toBe('| a | b |\n| ---: | --- |\n')
  })

  it('keeps the group label and caption', () => {
    expect(markdown('::: list-table "Caption" [group]\n- - A\n  - B\n:::'))
      .toBe('**group**\n\n|  |  |\n| --- | --- |\n| A | B |\n\nCaption\n')
  })

  it('flattens a block cell', () => {
    expect(markdown('::: list-table\n- - a\n  - > block\n  - b\n:::'))
      .toBe('|  |  |  |\n| --- | --- | --- |\n| a | block | b |\n')
  })

  it.each([
    ['::: list-table\n- - a\n    - nested\n:::\n', '|  |\n| --- |\n| a nested |\n'],
    ['::: list-table\n- - a\n    ```\n    code\n    ```\n:::\n', '|  |\n| --- |\n| a code |\n'],
  ])('keeps all nested cell content from 0.1', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})
