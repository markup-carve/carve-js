// C2-T-049: a `+` that opens no list with `-` either stays as written, and every other fix is made.
import { describe, expect, it } from 'vitest'
import { fix, lint } from '../public/index.ts'

const options = { rules: { 'djot-plus-bullet': 'on' } } as const

describe('a plus bullet that cannot be fixed', () => {
  it.each<[string, string, string, number]>([
    ['above a list', 'text\n+ a\n\n+ b\n', 'text\n+ a\n\n- b\n', 1],
    ['below a list', '+ a\n+ b\n\ntext\n+ c\n', '- a\n- b\n\ntext\n+ c\n', 2],
    ['between two lists', '+ a\n\ntext\n+ b\n\n+ c\n', '- a\n\ntext\n+ b\n\n- c\n', 2],
    ['in a quote', '> text\n> + a\n\n+ b\n', '> text\n> + a\n\n- b\n', 1],
    ['with nested bullets', 'text\n+ a\n\n+ b\n  + c\n', 'text\n+ a\n\n- b\n  - c\n', 2],
    ['two of them', 'text\n+ a\n\ntext\n+ b\n\n+ c\n', 'text\n+ a\n\ntext\n+ b\n\n- c\n', 1],
    ['with uneven markers', 'text\n+ a\n\n  + b\n+ c\n', 'text\n+ a\n\n  - b\n- c\n', 2],
    ['beside another rule', '**x**\n+ a\n\n+ **b**\n', '*x*\n+ a\n\n- *b*\n', 1],
    ['beside another rule that cannot be fixed everywhere', '*[HTML]: Hy\n\n~~a~~HTML~~s~~.\n+ a\n\n+ b\n', '*[HTML]: Hy\n\n~~a~~HTML~~s~~.\n+ a\n\n- b\n', 1],
  ])('%s holds back no other bullet', (_name, source, output, count) => {
    const result = fix(source, options)
    expect(result.output).toBe(output)
    expect(result.applied['djot-plus-bullet']).toBe(count)
    expect(fix(output, options)).toEqual({ output, applied: {} })
    expect(lint(output, options).some((entry) => entry.code === 'djot-plus-bullet')).toBe(true)
  })

  it('changes nothing where no bullet can be fixed', () => {
    expect(fix('text\n+ a\n+ b\n', options)).toEqual({ output: 'text\n+ a\n+ b\n', applied: {} })
  })
})
