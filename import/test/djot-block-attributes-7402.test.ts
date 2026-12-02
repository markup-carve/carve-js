import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const run = (input: string) => importDocument(input, { from: 'djot' })
const losses = (input: string) => run(input).diagnostics
  .filter(entry => entry.code === 'import-attribute-dropped')
  .map(entry => [entry.foreignType, entry.sourceLine, entry.range?.startOffset, entry.range?.endOffset])

describe('Djot block attributes stay in their container (carve#7402)', () => {
  it.each([
    ['div', '::: box\n{.a}\n:::\n\nnext\n', '::: box\n\n:::\n\nnext\n', [['block_attributes', 2, 8, 12]]],
    ['div before a quote', '::: box\n{.a}\n:::\n\n> q\n', '::: box\n\n:::\n\n> q\n', [['block_attributes', 2, 8, 12]]],
    ['div after a paragraph', '::: box\npara\n\n{.a}\n:::\n\nnext\n', '::: box\npara\n:::\n\nnext\n', [['block_attributes', 4, 14, 18]]],
    ['div, then a comment', '::: box\n{.a}\n:::\n\n{% c %}\n\nnext\n', '::: box\n\n:::\n\nnext\n', [['block_attributes', 2, 8, 12]]],
    ['blank line before the closer', '::: box\n{.a}\n\n:::\nnext\n', '::: box\n\n:::\n\nnext\n', [['block_attributes', 2, 8, 12]]],
    ['quote', '> {.a}\n\nnext\n', '>\n\nnext\n', [['block_attributes', 1, 2, 6]]],
    ['list item', '- {.a}\n\nnext\n', '- %%\n\nnext\n', [['block_attributes', 1, 2, 6]]],
    ['div in a list item before the next item', '- ::: w\n  {.a}\n  :::\n- next\n', '- ::: w\n\n  :::\n\n- next\n',
      [['block_attributes', 2, 10, 14]]],
    ['group in a list item before the next item', '- a\n\n  {.a}\n- b\n', '- a\n\n- b\n', [['block_attributes', 3, 7, 11]]],
    ['definition', ': term\n\n  {.a}\n\nnext\n', ':: term\n: %%\n\nnext\n', [['block_attributes', 3, 10, 14]]],
    ['footnote body', 'ref[^n]\n\n[^n]: {.a}\n\nnext\n', 'ref[^n]\n\n[^n]: %%\n\nnext\n', [['block_attributes', 3, 15, 19]]],
    ['quote in a div', '::: box\n> {.a}\n:::\n\nnext\n', '::: box\n>\n:::\n\nnext\n', [['block_attributes', 2, 10, 14]]],
    ['two groups before one close', '::: box\n{.a}\n{.b}\n:::\n\nnext\n', '::: box\n\n:::\n\nnext\n',
      [['block_attributes', 2, 8, 12], ['block_attributes', 3, 13, 17]]],
    ['document end', 'para\n\n{.a}\n', 'para\n', [['block_attributes', 3, 6, 10]]],
    ['nested quotes', '> > {.a}\n> next\n', '> >\n>\n> next\n', [['block_attributes', 1, 4, 8]]],
  ])('%s', (_name, input, carve, expected) => {
    const result = run(input)
    expect(result.source).toBe(carve)
    expect(losses(input)).toEqual(expected)
  })

  it('reports one loss in the documented shape', () => {
    expect(run('::: box\n{#x key="v w"}\n:::\n').diagnostics).toEqual([{
      code: 'import-attribute-dropped', severity: 'warning', channel: 'render-loss',
      message: 'Block attributes have no following block in their container; dropped.', foreignType: 'block_attributes',
      sourceLine: 2, fidelity: 'dropped', confidence: 'exact', range: { startOffset: 8, endOffset: 22 },
    }])
  })

  it('attaches a group written after the close, and only that one', () => {
    expect(run('::: box\n{.a}\n:::\n{.b}\nnext\n').source).toBe('::: box\n\n:::\n\n{.b}\nnext\n')
    expect(run('::: o\n::: i\n{.a}\n:::\n{.b}\n:::\nnext\n').source).toBe(':::: o\n::: i\n\n:::\n::::\n\n::: b\nnext\n:::\n')
    expect(losses('::: box\n{.a}\n:::\n{.b}\nnext\n')).toEqual([['block_attributes', 2, 8, 12]])
  })

  it('still attaches a group to the next block in the same container', () => {
    for (const input of ['{.a}\npara\n', '::: box\n{.a}\n```\ncode\n```\n:::\n', '::: box\n{.a}\n* * *\n:::\n', '{.a}\n{% c %}\npara\n']) {
      expect(run(input).source).toContain('{.a}')
      expect(losses(input)).toEqual([])
    }
  })

  it('reports nothing for a group that sets no attribute', () => {
    for (const group of ['{% c %}', '{   }', '{.}', '{#}']) expect(losses(`::: box\n${group}\n:::\n\nnext\n`)).toEqual([])
    expect(losses('::: box\n{k=""}\n:::\n')).toEqual([['block_attributes', 2, 8, 14]])
    expect(losses('::: box\n{.a}\n{% c %}\n:::\n\nnext\n')).toEqual([['block_attributes', 2, 8, 12]])
  })

  it('reports a group before a footnote definition once, as the footnote loss', () => {
    expect(run('{.a}\n\n[^n]: x\n\nref[^n]\n').diagnostics.map(entry => [entry.code, entry.foreignType]))
      .toEqual([['import-attribute-dropped', 'footnote']])
  })

  it('counts UTF-8 bytes and leaves a carriage return out of the range', () => {
    expect(losses('é ü\n\n::: box\n{.a}\n:::\n')).toEqual([['block_attributes', 4, 15, 19]])
    expect(losses('::: box\r\n{.a}\r\n:::\r\n\r\nnext\r\n')).toEqual([['block_attributes', 2, 9, 13]])
  })

  it('reports one loss per group on a long input', () => {
    const input = '::: box\n{.a}\n:::\n\n'.repeat(500) + 'next\n'
    const result = run(input)
    expect(result.diagnostics.length + (result.suppressedDiagnostics ?? 0)).toBe(500)
  })
})
