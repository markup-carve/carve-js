// carve-js#5833: ports the 0.1.17 test `test/djot-note-metadata.test.ts`. djot.js drops the attributes of a footnote
// definition before HTML exists; the import reports the loss at the attribute line, as 0.1 reported
// `djot-footnote-definition-attributes-dropped` at `line:3`.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const project = (input: string): unknown[] => importDocument(input, { from: 'djot' }).diagnostics
  .map((entry) => ({ code: entry.code, sourceLine: entry.sourceLine, range: entry.range, fidelity: entry.fidelity }))

const lines = (input: string): unknown[] => project(input)
  .filter((entry) => (entry as { code: string }).code === 'import-attribute-dropped')
  .map((entry) => (entry as { sourceLine: number }).sourceLine)

describe('Djot footnote definition attributes (carve-js#5833)', () => {
  it('reports the dropped attribute of the reproduction at its line and keeps the source', () => {
    const input = '[^m]: m\n\n {.c}\n [^n]: note\n\n more\n\nx[^n][^m]\n'
    const result = importDocument(input, { from: 'djot' })
    // markup-carve/carve#7094: definitions keep their place before the paragraph that references them.
    expect(result.source).toBe('[^m]: m\n\n  more\n\n[^n]: note\n\nx[^n][^m]\n')
    expect(project(input)).toEqual([
      { code: 'import-attribute-dropped', sourceLine: 3, range: { startOffset: 10, endOffset: 14 }, fidelity: 'dropped' },
    ])
  })

  // carve-js#5906: 0.1.17 reports each attribute block (`line:1`, `line:2`), replacing one loss per definition.
  it('reports one loss per attribute block, at its line, with positions on or off', () => {
    expect(project('{#a}\n{.b}\n[^n]: note\n\nx[^n]\n')).toEqual([
      { code: 'import-attribute-dropped', sourceLine: 1, range: { startOffset: 0, endOffset: 4 }, fidelity: 'dropped' },
      { code: 'import-attribute-dropped', sourceLine: 2, range: { startOffset: 5, endOffset: 9 }, fidelity: 'dropped' },
    ])
    expect(lines('x[^n]\n\n{.a}\n{.b}\n[^n]: y\n')).toEqual([3, 4])
    expect(project('é\n\n{.c}\n[^n]: x\n\nx[^n] `c`\n')).toEqual([
      { code: 'import-attribute-dropped', sourceLine: 3, range: { startOffset: 4, endOffset: 8 }, fidelity: 'dropped' },
    ])
    expect(project('{.a}\n[^a]: one\n\n{.b}\n[^b]: two\n\nx[^a][^b]\n').map((entry) => (entry as { sourceLine: number }).sourceLine))
      .toEqual([1, 4])
  })

  it('reports the attribute line, not a block right above it', () => {
    expect(project('# h\n{.c}\n[^n]: note\n\nx[^n]\n')).toEqual([
      { code: 'import-attribute-dropped', sourceLine: 2, range: { startOffset: 4, endOffset: 8 }, fidelity: 'dropped' },
    ])
    expect(project('{.a\n .b}\n[^n]: note\n\nx[^n]\n').map((entry) => (entry as { sourceLine: number }).sourceLine)).toEqual([1])
  })

  it('skips a block of Djot comments only (carve-js#5906)', () => {
    expect(lines('x[^n]\n\n{%c%}\n{#i}\n[^n]: y\n')).toEqual([4])
    expect(lines('{%c%}\n[^n]: y\n\nx[^n]\n')).toEqual([])
    expect(lines('{.a %c%}\n[^n]: y\n\nx[^n]\n')).toEqual([1])
    const headingBreak = 'x[^n]\n\n# h\n{%x%}{.y}\n{.a %c%}\n[^n]: y\n'
    expect(lines(headingBreak)).toEqual([5])
    // carve#2595: the attribute-only line also leaves a terminal heading soft break that native source drops.
    expect(project(headingBreak)).toContainEqual({ code: 'import-whitespace-normalized', sourceLine: undefined,
      range: undefined, fidelity: undefined })
    expect(lines('{.b}\n{.a %c}\n[^n]: y\n\nx[^n]\n')).toEqual([1, 2])
    expect(lines('{.a}\n{%c}\n[^n]: y\n\nx[^n]\n')).toEqual([1])
    expect(lines('{title="a\n {b}\n " .a}\n[^n]: y\n\nx[^n]\n')).toEqual([1])
  })

  it('reports nothing for definitions without attributes', () => {
    expect(project('[^n]: plain\n\nx[^n] `c`\n')).toEqual([])
    expect(project('{.c}\npara\n\n[^n]: plain\n\nx[^n]\n')).toEqual([])
  })
})
