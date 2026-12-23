// The shapes of carve-php#7729. The same rows stand in the carve-php and carve-rs suites.
import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, render, writeWithDiagnostics } from '../src/index.ts'

it('forms an image behind an unclosed note', () => {
  expect(render('^[![[^] %% ](u)').trimEnd()).toBe('<p>^[<img src="u" alt="[^] %% "></p>')
})

describe('C2-W-088, C2-I-089: a leading caret behind a text note', () => {
  it.each([
    ['![%%^[[\\^[^]](u)\n', '![%%^[[^[^]](u)\n'],
    ['![^[[\\^[%%]](u)\n', '![^[[^[%%]](u)\n'],
    ['^[a [\\^[b]](/u) z\n', '^[a [^[b]](/u) z\n'],
    ['^[a [\\^[b] c]{.x}\n', '^[a [^[b] c]{.x}\n'],
    ['x ^[a *s* [\\^[b]](/u) *t*\n', 'x ^[a *s* [^[b]](/u) *t*\n'],
    // The backslash of another construct stays.
    ['^[a [\\^[b]](/u) \\*t*\n', '^[a [^[b]](/u) \\*t*\n'],
    // No escape is left where the bare text reads back.
    ['*s* ^\\[a [\\^[b] c](u "t") [^[b]](/u)\n', '*s* ^[a [^[b] c](u "t") [^[b]](/u)\n'],
    ['^[/i/ [\\^b]{.x} [^[b]](/u)\n', '^[/i/ [^b]{.x} [^[b]](/u)\n'],
    // A later inline sequence without a note does not count, and an escaped opener goes with the caret it needed.
    ['- ^[a [\\^[b]](/u) z\n\n- a [\\^[b]](/u) z\n', '- ^[a [^[b]](/u) z\n\n- a [\\^[b]](/u) z\n'],
    ['^[a [^[b]](u) [^[b]](u) \\*t*\n', '^[a [^[b]](u) [^[b]](u) \\*t*\n'],
    // Without the note, or with a note that closes before it, the caret needs its backslash.
    ['a [\\^[b]](/u) z\n', 'a [\\^[b]](/u) z\n'],
    ['^[a] [\\^[b]](/u) z\n', '^[a] [\\^[b]](/u) z\n'],
  ])('formats %j as %j', (source, expected) => {
    for (const result of [formatWithDiagnostics(source), writeWithDiagnostics(parse(source))]) {
      expect(result.source).toBe(expected)
      expect(result.diagnostics).toEqual([])
    }
    expect(formatWithDiagnostics(expected).source).toBe(expected)
    expect(render(expected)).toBe(render(source))
  })
})

it.each([
  ['> > {%\r%}\r', '> > {% \r %}\r\n'],
  ['> >`=``}`}`\n', '> >`=``}`}`\n'],
])('formats %j as %j', (source, expected) => {
  expect(formatWithDiagnostics(source).source).toBe(expected)
})
