// C2-W-067, C2-I-102, carve#7898: a hard break that ends a continuation fragment keeps the recorded rows.
import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse } from '../src/index.ts'

const cases: readonly (readonly [string, string])[] = [
  ['|= a |\n+ | ba|= a |\n+ | ba\\  \\  |\n', '|= a |= |= |\n+ | ba | = a |\n+ | ba\\  \\  | |\n'],
  ['|= a |\n+ | ba\\  |\n', '|= a |= |\n+ | ba\\  |\n'],
  ['| a | |\n+ | c |\n+ | d\\ |\n', '| a | |\n+ | c |\n+ | d\\  |\n'],
  ['| a | b |\n+ | c\\ |\n+ | d |\n', '| a | b |\n+ | c\\ |\n+ | d |\n'],
  ['| a | b |\n+ | \\ |\n+ | d |\n', '| a | b |\n+ | \\ |\n+ | d |\n'],
  ['|= | < a | < |\n+ \\ | | c |\n', '|= \\  | < a | < |\n+ | | c |\n'],
  ['> | a | b |\n> +  z\\  \\  |\n> + ba |\n', '> | a | b |\n> + z\\  \\ | |\n> + ba | |\n'],
]

const shape = (source: string): string =>
  JSON.stringify(parse(source).children, (key, value: unknown) => (key === 'pos' ? undefined : value))

describe('carve#7898: a continuation fragment that ends in a hard break', () => {
  it.each(cases)('C2-W-003: %j keeps its tree and is formatted once', (input, expected) => {
    const once = formatWithDiagnostics(input)
    expect(once.source).toBe(expected)
    expect(once.diagnostics).toEqual([])
    expect(formatWithDiagnostics(once.source).source).toBe(once.source)
    expect(shape(once.source)).toBe(shape(input))
  })
})
