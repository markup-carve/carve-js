// carve-js#5833: ports the 0.1.17 test `test/djot-note-metadata.test.ts`. djot.js drops the attributes of a footnote
// definition before HTML exists; the import reports the loss at the attribute line, as 0.1 reported
// `djot-footnote-definition-attributes-dropped` at `line:3`.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const project = (input: string): unknown[] => importDocument(input, { from: 'djot' }).diagnostics
  .map((entry) => ({ code: entry.code, sourceLine: entry.sourceLine, range: entry.range, fidelity: entry.fidelity }))

describe('Djot footnote definition attributes (carve-js#5833)', () => {
  it('reports the dropped attribute of the reproduction at its line and keeps the source', () => {
    const input = '[^m]: m\n\n {.c}\n [^n]: note\n\n more\n\nx[^n][^m]\n'
    const result = importDocument(input, { from: 'djot' })
    expect(result.source).toBe('x[^n][^m]\n\n[^n]: note\n\n[^m]: m\n\n  more\n')
    expect(project(input)).toEqual([
      { code: 'import-attribute-dropped', sourceLine: 3, range: { startOffset: 10, endOffset: 14 }, fidelity: 'dropped' },
    ])
  })

  it('reports one loss per definition, at the first attribute line, with positions on or off', () => {
    expect(project('{#a}\n{.b}\n[^n]: note\n\nx[^n]\n')).toEqual([
      { code: 'import-attribute-dropped', sourceLine: 1, range: { startOffset: 0, endOffset: 4 }, fidelity: 'dropped' },
    ])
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

  it('reports nothing for definitions without attributes', () => {
    expect(project('[^n]: plain\n\nx[^n] `c`\n')).toEqual([])
    expect(project('{.c}\npara\n\n[^n]: plain\n\nx[^n]\n')).toEqual([])
  })
})
