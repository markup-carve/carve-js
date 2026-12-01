// carve#7238: the 0.1.17 note-metadata fixture reports the attribute block's own source line, even in containers.
import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const cases: [string, string, number][] = [
  ['list', '- {.c}\n  [^n]: note\n\nx[^n]', 1],
  ['list-note-paragraphs', '- {.c}\n  [^n]: note\n\n  a\n\n  b\n\nx[^n]', 1],
  ['list-note-sibling-paragraph', '- {.c}\n  [^n]: note\n\n  a\n- b\n\nx[^n]', 1],
  ['tab-list', '-\t{.c}\n\t[^n]: note\n\n\tpara2\n\nx[^n]', 1],
  ['list-sibling', '- {.c}\n  [^n]: note\n- b\n\nx[^n]', 1],
  ['ordered-list', '1. {.c}\n   [^n]: note\n\nx[^n]', 1],
  ['alpha-list', 'a. {.c}\n   [^n]: note\n\nx[^n]', 1],
  ['roman-list', 'iv. {.c}\n    [^n]: note\n\nx[^n]', 1],
  ['quote-in-list', '- > {.c}\n  > [^n]: note\n\nx[^n]', 1],
  ['list-in-quote', '> - {.c}\n>   [^n]: note\n>\n> x[^n]', 1],
  ['pending-list-outdent', '- {.c}\n[^n]: note\n\nx[^n]', 1],
  ['next-list-item', '- a\n- {.c}\n  [^n]: note\n\nx[^n]', 2],
  ['container-attributes', '{.a}\n- {.b}\n  [^n]: note\n\nx[^n]', 2],
  ['quote-attributes', '{.a}\n> {.b}\n> [^n]: note\n>\n> x[^n]', 2],
  ['separated', '{.c}\n\n[^n]: note\n\nx[^n]', 1],
]

it.each(cases)('reports only the dropped footnote attribute in %s (carve#7238)', (_name, input, line) => {
  const result = importDocument(input, { from: 'djot' })
  expect(result.diagnostics.map(({ code, sourceLine }) => [code, sourceLine])).toEqual([['import-attribute-dropped', line]])
})

it('keeps a quote attribute and reports each of two dropped note blocks once (carve#7238)', () => {
  const input = '{.a}\n> {.b}\n> {.c}\n> [^n]: note\n>\n> x[^n]'
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toContain('{.a}')
  expect(result.diagnostics.map(({ code, sourceLine }) => [code, sourceLine])).toEqual([
    ['import-attribute-dropped', 2], ['import-attribute-dropped', 3],
  ])
})
