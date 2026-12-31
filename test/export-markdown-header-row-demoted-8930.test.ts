import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'
import { listTableExtension } from '../extensions/blocks/list-table.ts'

const SPAN = 'table-span-flattened'
const DEMOTED = 'table-header-row-demoted'

describe('carve#8930: the Markdown export reports a demoted header row only for a row with a header cell', () => {
  it('reports only the span of a table without a header row', () => {
    const result = toMarkdown(parse('| a |\n| ^ |\n'))
    expect(result.output).toBe('|  |\n| --- |\n| a |\n|  |\n')
    expect(result.diagnostics.map(({ code }) => code)).toEqual([SPAN])
  })

  it.each([
    ['a row of row spans', '| a | b |\n| ^ | ^ |\n', [SPAN, SPAN]],
    ['a header row above a row of text', '|= a |\n| ^ |\n', []],
    ['a row of spans in the table head', '|= a |\n|= ^ |\n', [SPAN, DEMOTED]],
    ['a marked span below a body row', '| a |\n|= ^ |\n', [SPAN]],
    ['a second header row', '|= a |\n|= b |\n', [DEMOTED]],
    ['a header row below a body row', '| a | b |\n|= c |= d |\n', [DEMOTED]],
    ['a header cell beside a row span', '| a | b |\n| ^ |= c |\n', [SPAN, DEMOTED]],
    ['a header cell with a column span', '| a | b |\n|= c | < |\n', [DEMOTED, SPAN]],
  ])('%s', (_name, source, codes) => {
    expect(toMarkdown(parse(source)).diagnostics.map(({ code }) => code)).toEqual(codes)
  })

  it.each([
    ['a span mark in the head', '{header-rows=2}\n::: list-table\n- - a\n- - ^\n- - b\n:::\n', '|= a |\n|= ^ |\n| b |\n', [DEMOTED, SPAN]],
    ['a head without a body', '{header-rows=2}\n::: list-table\n- - a\n- - ^\n:::\n', '|= a |\n|= ^ |\n', [DEMOTED, SPAN]],
    ['two header rows', '{header-rows=2}\n::: list-table\n- - a\n- - b\n- - c\n:::\n', '|= a |\n|= b |\n| c |\n', [DEMOTED]],
    ['a span mark in the body', '{header-rows=1}\n::: list-table\n- - a\n- - b\n- - ^\n:::\n', '|= a |\n| b |\n| ^ |\n', [SPAN]],
    ['no header row', '::: list-table\n- - a\n- - ^\n:::\n', '| a |\n| ^ |\n', [SPAN]],
  ])('a list table reports what its native table reports: %s', (_name, list, native, codes) => {
    const table = toMarkdown(parse(native))
    // A native span is reported at the cell that covers it, a list-table span at its mark, so the order differs.
    expect(table.diagnostics.map(({ code }) => code).sort()).toEqual(codes)
    for (const tree of [parse(list), parse(list, { extensions: [listTableExtension] })]) {
      const result = toMarkdown(tree)
      expect(result.output).toBe(table.output)
      expect(result.diagnostics.map(({ code }) => code).sort()).toEqual(codes)
    }
  })
})
