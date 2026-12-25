// carve#8789
import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

describe('a dropped first line leaves no empty line in the Markdown export', () => {
  it.each([
    ['a\n\n`\\newpage`{=latex}\nb\n\n- `x`{=latex}\n  c\n\n> `x`{=latex}\n> d\n', 'a\n\nb\n\n- c\n\n> d\n'],
    ['a\n\n```=html\n```\n\nb\n', 'a\n\nb\n'],
    ['`x`{=latex}\n- a\n', '\\- a\n'],
    ['`x`{=latex}\n1. a\n', '1\\. a\n'],
    ['[^n]: `x`{=latex}\n  d\n\nx[^n]\n', 'x[^n]\n\n[^n]: d\n'],
    ['a\n`x`{=latex}\nb\n', 'a\nb\n'],
  ])('writes %j', (source, expected) => {
    expect(toMarkdown(parse(source)).output).toBe(expected)
  })
})
