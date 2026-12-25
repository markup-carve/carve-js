// carve#8809
import { describe, expect, it } from 'vitest'
import { listTable } from '../extensions/blocks/list-table.ts'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const HEAD = '|  |  |\n| --- | --- |\n'

describe('the captions in the cells of a list table, in the Markdown export', () => {
  it.each([
    ['a quote and an image', '- - > q\n    ^ Source: Kant\n  - ![i](x.png)\n    ^ Figure one\n', '| q Source: Kant | ![i](x.png) Figure one |\n', 2],
    ['a code block between blocks', '- - a\n\n    ```\n    c\n    ```\n    ^ Cap *b*\n\n    d\n  - x\n', '| a c Cap **b** d | x |\n', 1],
    ['a block in a nested list', '- - - > q\n      ^ deep\n  - x\n', '| q deep | x |\n', 1],
    ['a cell that keeps its blocks', '- - ```\n    c\n    ```\n    ^ Listing #: L\n\n    |= a |\n    | b |\n  - x\n', '| c Listing 1: L \\| a \\| \\| --- \\| \\| b \\| | x |\n', 1],
    ['numbers', '- - ```\n    c\n    ```\n    ^ Listing #: L\n  - ```\n    d\n    ```\n    ^ Listing #: M\n', '| c Listing 1: L | d Listing 2: M |\n', 2],
  ])('keeps the caption of %s', (_, rows, expected, losses) => {
    for (const extensions of [listTable().extensions, []]) {
      const { output, diagnostics } = toMarkdown(parse(`::: list-table\n${rows}:::\n`, { extensions }))
      expect(output).toBe(HEAD + expected)
      expect(diagnostics.map(({ code }) => code)).toEqual(Array<string>(losses).fill('markdown-caption-flattened'))
    }
  })
})
