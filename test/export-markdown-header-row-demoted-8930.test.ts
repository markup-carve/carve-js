import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'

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
    ['a row of spans in the table head', '|= a |\n|= ^ |\n', [SPAN]],
    ['a second header row', '|= a |\n|= b |\n', [DEMOTED]],
    ['a header row below a body row', '| a | b |\n|= c |= d |\n', [DEMOTED]],
    ['a header cell beside a row span', '| a | b |\n| ^ |= c |\n', [SPAN, DEMOTED]],
    ['a header cell with a column span', '| a | b |\n|= c | < |\n', [DEMOTED, SPAN]],
  ])('%s', (_name, source, codes) => {
    expect(toMarkdown(parse(source)).diagnostics.map(({ code }) => code)).toEqual(codes)
  })
})
