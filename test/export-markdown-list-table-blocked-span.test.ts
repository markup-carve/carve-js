import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'
import { listTableExtension } from '../extensions/blocks/list-table.ts'

const SPAN = 'table-span-flattened'
const DEMOTED = 'table-header-row-demoted'

describe('C2-X-076: the Markdown export writes a list-table span mark that joins nothing as text', () => {
  it.each([
    ['a mark below the head',
      '{header-rows=1}\n::: list-table\n- - a\n- - ^\n:::\n',
      '|= a |\n| ^ |\n',
      '| a |\n| --- |\n| ^ |\n', []],
    ['a mark below the head in a header column',
      '{header-rows=1 header-cols=1}\n::: list-table\n- - a\n- - ^\n:::\n',
      undefined,
      '| a |\n| --- |\n| ^ |\n', [DEMOTED]],
    ['a mark in the first row and column',
      '{header-rows=1}\n::: list-table\n- - ^\n  - <\n- - <\n  - b\n:::\n',
      '|= ^ |= < |\n| < | b |\n',
      '| ^ |  |\n| --- | --- |\n| < | b |\n', [SPAN]],
    ['a mark in the first row of the foot',
      '{footer-rows=1}\n::: list-table\n- - a\n- - ^\n:::\n',
      undefined,
      '|  |\n| --- |\n| a |\n| ^ |\n', []],
    ['a foot whose attribute has capital letters',
      '{Footer-Rows=1}\n::: list-table\n- - a\n- - ^\n:::\n',
      undefined,
      '|  |\n| --- |\n| a |\n| ^ |\n', []],
    ['a mark below a wide cell',
      '::: list-table\n- - a\n  - <\n- - ^\n  - ^\n:::\n',
      '| a | < |\n| ^ | ^ |\n',
      '|  |  |\n| --- | --- |\n| a |  |\n| ^ | ^ |\n', [SPAN]],
    ['a column mark beside a row span',
      '::: list-table\n- - a\n  - b\n- - ^\n  - <\n:::\n',
      '| a | b |\n| ^ | < |\n',
      '|  |  |\n| --- | --- |\n| a | b |\n|  | < |\n', [SPAN]],
    ['a mark past the end of a short row',
      '::: list-table\n- - a\n- - b\n  - ^\n:::\n',
      '| a |\n| b | ^ |\n',
      '|  |  |\n| --- | --- |\n| a |  |\n| b | ^ |\n', []],
  ])('%s', (_name, list, native, output, codes) => {
    const trees = [parse(list), parse(list, { extensions: [listTableExtension] }), ...(native === undefined ? [] : [parse(native)])]
    for (const tree of trees) {
      const result = toMarkdown(tree)
      expect(result.output).toBe(output)
      expect(result.diagnostics.map(({ code }) => code)).toEqual(codes)
    }
  })

  it('starts a group at a header row inside the body, as the HTML renderer does', () => {
    const list = '::: list-table\n- - a\n  - b\n- -{header-row} c\n  - ^\n- - ^\n  - ^\n:::\n'
    const result = toMarkdown(parse(list, { extensions: [listTableExtension] }))
    expect(result.output).toBe('|  |  |\n| --- | --- |\n| a | b |\n| c | ^ |\n|  |  |\n')
    expect(result.diagnostics.map(({ code }) => code)).toEqual([DEMOTED, SPAN, SPAN])
  })
})
