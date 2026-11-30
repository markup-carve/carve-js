// carve#7167: 0.1.18 carve-php ATableWhoseCellsHoldBlocksImportsAsAListTableTest shapes, as 0.1.17 wrote them.
import { describe, expect, it } from 'vitest'
import { listTable } from '../extensions/blocks/list-table.ts'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string, extensions = listTable().extensions): string =>
  toMarkdown(parse(source, { extensions })).output

describe('list-table Markdown export (carve#7167)', () => {
  it('keeps an escaped caret cell as text', () => {
    const source = '{header-rows=1}\n::: list-table "Steps"\n- - Step\n  - Detail\n- -{header} 1\n\n  - Install.\n\n'
      + '    ```\n    npm i\n    ```\n- - \\^\n  - <\n:::\n'
    expect(markdown(source))
      .toBe('| Step | Detail |\n| --- | --- |\n| 1 | Install. npm i |\n| ^ |  |\n\nSteps\n')
  })

  it('reads every list of a row as cells', () => {
    expect(markdown('::: list-table [Lbl]\n- - a\n  - b\n\n  1. c\n  2. d\n:::\n'))
      .toBe('**Lbl**\n\n|  |  |  |  |\n| --- | --- | --- | --- |\n| a | b | c | d |\n')
  })

  it('joins a block after a row list to the cell before it', () => {
    expect(markdown('::: list-table\n- - a\n  - b\n\n  tail\n:::\n')).toBe('|  |  |\n| --- | --- |\n| a | b tail |\n')
  })

  it('writes one space between a code block and the block after it', () => {
    expect(markdown('::: list-table\n- - a\n\n    ```\n    x\n\n      y\n    ```\n\n  tail\n:::\n'))
      .toBe('|  |\n| --- |\n| a x    y tail |\n')
  })

  it('writes the table without the extension registered', () => {
    expect(markdown('::: list-table\n- - a\n  - b\n:::\n', [])).toBe('|  |  |\n| --- | --- |\n| a | b |\n')
  })

  it('keeps a div whose row starts with a paragraph a container', () => {
    expect(markdown('::: list-table\n- a\n:::\n')).toBe('- a\n')
  })
})
