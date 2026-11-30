// carve#7147: the Markdown export writes list alternation after a flattened container as 0.1.17 did.
import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'

const md = (source: string, smartTypography?: boolean): string =>
  toMarkdown(parse(source), smartTypography === undefined ? {} : { smartTypography }).output

describe('a list after a flattened container takes the other marker (carve#7147)', () => {
  it('writes the ticket input', () => {
    expect(md('::: note\n- a\n:::\n\n- b\n')).toBe('- a\n\n* b\n')
  })

  it.each([
    ['::: warning\n1. a\n:::\n\n1. b\n', '1. a\n\n1) b\n'],
    [':: t\n: - a\n\n- b\n', '**t**\n\n- a\n\n* b\n'],
    ['- a\n\n::: note\n- b\n:::\n', '- a\n\n* b\n'],
    ['::: note\n- a\n:::\n\n::: tip\n- b\n:::\n', '- a\n\n* b\n'],
    ['::: note\n- a\n\npara\n:::\n\n- b\n', '- a\n\npara\n\n- b\n'],
    ['- x\n\n  ::: note\n  - a\n  :::\n\n  - b\n', '- x\n  - a\n  * b\n'],
  ])('writes %j', (source, expected) => {
    expect(md(source)).toBe(expected)
  })
})
