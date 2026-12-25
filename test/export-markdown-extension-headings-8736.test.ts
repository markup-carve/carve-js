// carve#8736
import { describe, expect, it } from 'vitest'
import { listTable } from '../extensions/blocks/list-table.ts'
import { parse } from '../src/api.ts'
import { decodeTree } from '../src/ast-json.ts'
import { toMarkdown } from '../src/export/index.ts'
import { detailsExtension, spoilerExtensions } from '../src/extensions/standard/details.ts'

describe('the headings and notes in the blocks of an extension, in the Markdown export', () => {
  it.each([
    ['::: list-table\n- - {#a}\n    = X\n:::\n\n:: t\n: {#a}\n  = Y\n\n</#a>\n', '|  |\n| --- |\n| X |\n\n**t**\n\n# Y\n\nX\n'],
    ['::: list-table\n- - = H\n:::\n\n= H\n\n= H\n\n</#H> </#H-2> </#H-3>\n', '|  |\n| --- |\n| H |\n\n# H\n\n# H\n\nH [H](#h) [H](#h-1)\n'],
    ['> ::: list-table\n> - - ::: list-table\n>     - - {#a}\n>         = X\n>     :::\n> :::\n\n{#a}\n= Y\n\n</#a>\n', '> |  |\n> | --- |\n> | \\|  \\| \\| --- \\| \\| X \\| |\n\n# Y\n\nX\n'],
    ['::: details\n{#a}\n= X\n:::\n\n{#a}\n= Y\n\n</#a>\n', '# X\n\n# Y\n\n[X](#x)\n'],
    ['::: spoiler\n= H\n:::\n\n= H\n\n</#H> </#H-2>\n', '# H\n\n# H\n\n[H](#h) [H](#h-1)\n'],
    ['x[^n]\n\n= H\n\n[^n]: ::: details\n      = H\n      :::\n\n</#H> </#H-2>\n', 'x[^n]\n\n# H\n\n[H](#h) [H](#h-1)\n\n[^n]: # H\n'],
    ['::: list-table "C^[cap]"\n- - q^[one]\n:::\n', '|  |\n| --- |\n| q[^1] |\n\nC[^2]\n\n[^1]: one\n[^2]: cap\n'],
    ['::: details "More"\n= H\n:::\n\n= H-1\n\n{#z}\n= H\n\n[go](#z)\n', '**More**\n\n# H\n\n# H-1\n\n# H\n\n[go](#h-2)\n'],
    ['::: list-table "C[^n]"\n- - x\n:::\n\nb[^m]\n\n[^n]: ::: details\n      {#p}\n      = X\n      :::\n\n[^m]: ::: details\n      {#q}\n      = X\n      :::\n\n[a](#p) [b](#q)\n', '|  |\n| --- |\n| x |\n\nC[^n]\n\nb[^m]\n\n[a](#x) [b](#x-1)\n\n[^n]: # X\n[^m]: # X\n'],
  ])('writes %j', (source, expected) => {
    const extensions = [...listTable().extensions, detailsExtension, ...spoilerExtensions]
    expect(toMarkdown(parse(source, { extensions })).output).toBe(expected)
  })

  it('gives a heading that the profile takes out no anchor', () => {
    const tree = parse('::: details\n{#custom}\n= Hello\n:::\n\n[go](#custom)\n', { extensions: [detailsExtension] })
    expect(toMarkdown(tree, { profile: 'comment' }).output).toBe('\\# Hello\n\n[go](#custom)\n')
  })

  it.each([
    ['head',
      '{"type":"document","astVersion":"3.0","children":[{"type":"table","columns":[{"type":"table_column"}],"children":[{"type":"table_head","children":[{"type":"table_row","children":[{"type":"table_cell","header":false,"children":[{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"X"}]}]}]}]},{"type":"table_body","children":[{"type":"table_row","children":[{"type":"table_cell","header":false,"children":[{"type":"cell_paragraph","children":[{"type":"text","value":"b"}]}]}]}]}]},{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"Y"}]},{"type":"paragraph","children":[{"type":"xref","key":"a","namespace":"heading"}]}]}',
      '|  |\n| --- |\n| # X |\n| b |\n\n# Y\n\nX\n'],
    ['foot',
      '{"type":"document","astVersion":"3.0","children":[{"type":"table","columns":[{"type":"table_column"}],"children":[{"type":"table_body","children":[{"type":"table_row","children":[{"type":"table_cell","header":false,"children":[{"type":"cell_paragraph","children":[{"type":"text","value":"b"}]}]}]}]},{"type":"table_foot","children":[{"type":"table_row","children":[{"type":"table_cell","header":false,"children":[{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"X"}]}]}]}]}]},{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"Y"}]},{"type":"paragraph","children":[{"type":"xref","key":"a","namespace":"heading"}]}]}',
      '|  |\n| --- |\n| b |\n| # X |\n\n# Y\n\nX\n'],
    ['list table empty fallback',
      '{"type":"document","astVersion":"3.0","extensions":[{"name":"carve.listTable","version":"1","required":false,"slots":["rows"]}],"children":[{"type":"block_extension","name":"carve.listTable","version":"1","children":[],"fallback":[],"slots":{"rows":[{"type":"list","marker":{"kind":"bullet","char":"-"},"spacing":"tight","children":[{"type":"list_item","children":[{"type":"list","marker":{"kind":"bullet","char":"-"},"spacing":"tight","children":[{"type":"list_item","children":[{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"X"}]}]}]}]}]}]}},{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"Y"}]},{"type":"paragraph","children":[{"type":"xref","key":"a","namespace":"heading"}]}]}',
      '|  |\n| --- |\n| X |\n\n# Y\n\n[Y](#y)\n'],
    ['include caption',
      '{"type":"document","astVersion":"3.0","children":[{"type":"include","path":"f.crv","options":{"code":true},"file":"f.crv","children":[{"type":"paragraph","children":[{"type":"text","value":"c"}]}],"caption":{"type":"caption","children":[{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"X"}]}]}},{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"Y"}]},{"type":"paragraph","children":[{"type":"xref","key":"a","namespace":"heading"}]}]}',
      'c\n\n# Y\n\n[Y](#y)\n'],
    ['nested note',
      '{"type":"document","astVersion":"3.0","extensions":[{"name":"org.x.box","version":"1","required":false,"slots":[]}],"children":[{"type":"block_extension","name":"org.x.box","version":"1","children":[],"fallback":[{"type":"include","path":"f.crv","options":{},"file":"f.crv","children":[{"type":"footnote","key":"n","namespace":"footnote","children":[{"type":"heading","level":1,"attrs":{"id":"z"},"children":[{"type":"text","value":"Z"}]}]}]}]},{"type":"footnote","key":"n","namespace":"footnote","children":[{"type":"heading","level":1,"attrs":{"id":"x"},"children":[{"type":"text","value":"X"}]}]},{"type":"paragraph","children":[{"type":"text","value":"q"},{"type":"footnote_ref","key":"n","namespace":"footnote"},{"type":"xref","key":"x","namespace":"heading"}]}]}',
      'q[^n][X](#x)\n\n[^n-2]: # Z\n[^n]: # X\n'],
    ['empty fallback',
      '{"type":"document","astVersion":"3.0","extensions":[{"name":"org.x.box","version":"1","required":false,"slots":[]}],"children":[{"type":"block_extension","name":"org.x.box","version":"1","children":[{"type":"heading","level":1,"attrs":{"id":"Y"},"children":[{"type":"text","value":"X"}]}],"fallback":[]},{"type":"heading","level":1,"attrs":{"id":"Y"},"children":[{"type":"text","value":"Y"}]},{"type":"paragraph","children":[{"type":"xref","key":"Y","namespace":"heading","href":"#Y"}]}]}',
      '# X\n\n# Y\n\n[Y](#y)\n'],
  ])('counts the headings of a supplied tree: %s', (_, tree, expected) => {
    expect(toMarkdown(decodeTree(tree)).output).toBe(expected)
  })

  it.each([
    ['{"type":"table","columns":[{"type":"table_column"}],"children":[{"type":"table_body","children":[{"type":"table_row","children":[{"type":"table_cell","header":false,"children":[{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"X"}]}]}]}]}]}',
      '|  |\n| --- |\n| # X |\n\n# Y\n\nX\n'],
    ['{"type":"block_quote","children":[{"type":"paragraph","children":[{"type":"text","value":"q"}]}],"caption":{"type":"caption","children":[{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"X"}]}]}}',
      '> q\n\n\\# X\n\n# Y\n\nX\n'],
  ])('gives a heading on one line no anchor: %s', (block, expected) => {
    const rest = ',{"type":"heading","level":1,"attrs":{"id":"a"},"children":[{"type":"text","value":"Y"}]},{"type":"paragraph","children":[{"type":"xref","key":"a","namespace":"heading","href":"#a"}]}]}'
    const tree = decodeTree(`{"type":"document","astVersion":"3.0","stages":["referenceResolution"],"children":[${block}${rest}`)
    expect(toMarkdown(tree).output).toBe(expected)
  })
})
