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
    ['a nested list table', '- - a\n  - ::: list-table "Do *not* renew"\n    - - Phone\n      - Email\n    :::\n', '| a | Phone Email Do **not** renew |\n', 1],
    ['numbers', '- - ```\n    c\n    ```\n    ^ Listing #: L\n  - ```\n    d\n    ```\n    ^ Listing #: M\n', '| c Listing 1: L | d Listing 2: M |\n', 2],
  ])('keeps the caption of %s', (_, rows, expected, losses) => {
    for (const extensions of [listTable().extensions, []]) {
      const { output, diagnostics } = toMarkdown(parse(`::: list-table\n${rows}:::\n`, { extensions }))
      expect(output).toBe(HEAD + expected)
      expect(diagnostics.map(({ code }) => code)).toEqual(Array<string>(losses).fill('markdown-caption-flattened'))
    }
  })

  it('keeps the number of a caption beside an include', () => {
    const source = '::: list-table\n- - ```\n    c\n    ```\n    ^ Listing #: L\n  - {{ b }}\n:::\n'
    const tree = parse(source, { extensions: listTable().extensions, includes: () => ({ id: 'b', text: 'q\n' }) })
    expect(toMarkdown(tree).output).toBe(`${HEAD}| c Listing 1: L | q |\n`)
    const two = parse(source, { extensions: listTable().extensions, includes: () => ({ id: 'b', text: '```\nd\n```\n^ Listing #: M\n' }) })
    expect(toMarkdown(two).output).toContain('| c Listing 1: L |')
  })
})

describe('a list table in the Markdown export', () => {
  const both = (source: string): { output: string, codes: string[] } => {
    const [claimed, plain] = [listTable().extensions, []].map((extensions) => {
      const { output, diagnostics } = toMarkdown(parse(source, { extensions }))
      return { output, codes: diagnostics.map(({ code }) => code) }
    })
    expect(claimed).toEqual(plain)
    return claimed!
  }

  it('keeps the title and the label of a div in a cell, and reports the container', () => {
    expect(both('::: list-table\n- - Team\n  - ::: offer "Do not renew" [Later]\n    Contact support.\n    :::\n:::\n')).toEqual({
      output: `${HEAD}| Team | **Do not renew** **Later** Contact support. |\n`, codes: ['markdown-container-flattened'],
    })
    expect(both('::: list-table\n- - a\n  - ::: offer\n    b\n    :::\n:::\n').output).toBe(`${HEAD}| a | b |\n`)
  })

  it('C2-B-211: reads the whole list of alignments or none of it', () => {
    const table = (aligns: string): string => both(`{aligns="${aligns}"}\n::: list-table\n- - a\n  - b\n:::\n`).output
    expect(table('right, left')).toBe('|  |  |\n| ---: | :--- |\n| a | b |\n')
    for (const aligns of ['right,x', 'Right,left', 'right,']) expect(table(aligns)).toBe(`${HEAD}| a | b |\n`)
  })
})
