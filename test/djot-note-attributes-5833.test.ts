// Port of carve-js 0.1.17 test/djot-note-metadata.test.ts (carve-js#5833): Djot import reports the attributes of a
// footnote definition it drops, at their source, and changes nothing else.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/formats.ts'

const lines = (input: string): number[] => importDocument(input, { from: 'djot' }).diagnostics
  .filter((entry) => entry.code === 'import-attribute-dropped' && entry.foreignType === 'footnote')
  .map((entry) => Buffer.from(input).subarray(0, entry.range!.startOffset).toString().split('\n').length)

describe('Djot footnote definition attributes (carve-js#5833)', () => {
  it('reports the dropped attribute on its own line and keeps the source', () => {
    const input = '[^m]: m\n\n {.c}\n [^n]: note\n\n more\n\nx[^n][^m]\n'
    const result = importDocument(input, { from: 'djot' })
    expect(result.diagnostics).toEqual([{
      code: 'import-attribute-dropped', severity: 'warning', channel: 'render-loss',
      message: 'Attributes of a footnote definition dropped', foreignType: 'footnote', range: { startOffset: 10, endOffset: 14 },
    }])
    expect(result.source).toBe('x[^n][^m]\n\n[^n]: note\n\n[^m]: m\n\n  more\n')
  })

  it('scans a long run of attributed definitions once', () => {
    let input = 'x\n\n'
    for (let i = 0; i < 300; i++) input += `{.a}\n[^n${i}]: y\n`
    expect(lines(input)).toEqual(Array.from({ length: 100 }, (_, i) => 3 + 2 * i))
  })

  it.each([
    ['x[^n]\n\n{.a}\n{.b}\n[^n]: y\n', [3, 4]],
    ['x`c`[^n]\n\n{.a\n .b}\n[^n]: y\n', [3]],
    ['x[^n][^o]\n\n{.a}\n[^n]: y\n\n{.b}\n[^o]: z\n', [3, 6]],
    ['> x[^n]\n>\n> {.a}\n> [^n]: y\n', [3]],
    ['x\n\n{key="a}b"}\n[^n]: y\n', [3]],
    ['x[^n]\n\n{%c%}\n{#i}\n[^n]: y\n', [4]],
    ['x[^n]\n\n{%c%}\n[^n]: y\n', []],
    ['x[^n]\n\n[^n]: y {.a}\n', []],
    ['x[^n][^o]\n\n{.a}\n[^n]: y\n{.b}\n[^o]: z\n', [3, 5]],
  ])('reports %j at lines %j', (input, expected) => {
    expect(lines(input)).toEqual(expected)
  })
})
