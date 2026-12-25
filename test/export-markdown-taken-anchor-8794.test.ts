// carve#8794
import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

describe('a numbered heading anchor of the Markdown export', () => {
  it.each([
    ['= H\n\n= H-1\n\n{#z}\n= H\n\n</#z>\n', '# H\n\n# H-1\n\n# H\n\n[H](#h-2)\n'],
    ['= H\n\n= H\n\n{#z}\n= H-1\n\n</#z>\n', '# H\n\n# H\n\n# H-1\n\n[H-1](#h-1-1)\n'],
    ['= H\n\n= H-1\n\n= H-2\n\n{#y}\n= H\n\n{#z}\n= H\n\n</#y> </#z>\n', '# H\n\n# H-1\n\n# H-2\n\n# H\n\n# H\n\n[H](#h-3) [H](#h-4)\n'],
    ['[^n]: {#z}\n  = H\n\n= H\n\n= H-1\n\nx[^n] </#z>\n', '# H\n\n# H-1\n\nx[^n] [H](#h-2)\n\n[^n]: # H\n'],
    ['= !\n\n= -1\n\n{#z}\n= ?\n\n</#z>\n', '# !\n\n# -1\n\n# ?\n\n[?](#-2)\n'],
  ])('skips a taken one in %j', (source, expected) => {
    expect(toMarkdown(parse(source)).output).toBe(expected)
  })
})
