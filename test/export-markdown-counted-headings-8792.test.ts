// carve#8792
import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

describe('the headings the Markdown export counts for anchors', () => {
  it.each([
    [':: term\n: = A\n\n::: figure\n= B\n\n![x](y)\n:::\n\n::: list-table\n- - one\n  - = C\n:::\n\n= A\n\n= B\n\n= C\n\n</#A> </#A-2>\n\n</#B> </#B-2>\n\n</#C> </#C-2>\n', '**term**\n\n# A\n\n# B\n\n![x](y)\n\n|  |  |\n| --- | --- |\n| one | C |\n\n# A\n\n# B\n\n# C\n\n[A](#a) [A](#a-1)\n\n[B](#b) [B](#b-1)\n\nC [C](#c)\n'],
    ['::: list-table\n= H\n\n- - a\n:::\n\n= H\n\n</#H> </#H-2>\n', '# H\n\n- - a\n\n# H\n\n[H](#h) [H](#h-1)\n'],
    ['::: list-table\n- - {#a}\n    = X\n:::\n\n{#a}\n= Y\n\n</#a>\n', '|  |\n| --- |\n| X |\n\n# Y\n\nX\n'],
  ])('writes %j', (source, expected) => {
    expect(toMarkdown(parse(source)).output).toBe(expected)
  })
})
