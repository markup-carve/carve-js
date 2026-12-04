import { describe, expect, it } from 'vitest'
import { importDocument } from '../../public/formats.ts'

const gfm = (source: string): string => importDocument(source, { from: 'gfm' }).source

describe('GFM table note calls keep the label of the definition (carve-js#6116)', () => {
  it.each([
    ['[^A|B]: Note.\n\n| T[^a\\|b] |\n|---|\n', '|= T[^A%7CB] |\n\n[^A%7CB]: Note.\n'],
    ['| T[^a\\|b] |\n|---|\n\n[^A|B]: Note.\n', '|= T[^A%7CB] |\n\n[^A%7CB]: Note.\n'],
    ['[^A|B]: Note.\n\n> | T[^a\\|b] |\n> |---|\n', '> |= T[^A%7CB] |\n\n[^A%7CB]: Note.\n'],
    ['[^A|B]: Note.\n\n- | T[^a\\|b] |\n  |---|\n', '- |= T[^A%7CB] |\n\n[^A%7CB]: Note.\n'],
    ['P[^a|B]\n\n[^A|B]: Note.\n\n| T[^a\\|b] | [^A\\|b] |\n|---|---|\n',
      'P[^A%7CB]\n\n|= T[^A%7CB] |= [^A%7CB] |\n\n[^A%7CB]: Note.\n'],
    ['[^A|B]: One.\n\n[^a|b]: Two.\n\n| T[^a\\|b] |\n|---|\n', '|= T[^A%7CB] |\n\n[^A%7CB]: One.\n'],
    ['[^a|b]: One.\n\n[^a|b]: Two.\n\n| T[^a\\|b] |\n|---|\n', '|= T[^a%7Cb] |\n\n[^a%7Cb]: One.\n'],
    ['[^ẞ|B]: Note.\n\n| T[^ss\\|b] |\n|---|\n', '|= T[^%E1%BA%9E%7CB] |\n\n[^%E1%BA%9E%7CB]: Note.\n'],
    ['[^A\\|B]: Note.\n\n| T[^a\\|b] |\n|---|\n', '|= T[^A\\|B] |\n\n[^A\\|B]: Note.\n'],
    ['[^A%7CB]: Z.\n\n[^A|B]: Note.\n\n| T[^a\\|b] [^a%7cb] |\n|---|\n',
      '|= T[^A\\|B] [^A%7CB] |\n\n[^A%7CB]: Z.\n\n[^A\\|B]: Note.\n'],
    ['[^A%7CB]: Z.\n\n[^A\\|B]: Y.\n\n[^A|B]: Note.\n\n| T[^a\\|b] |\n|---|\n',
      '|= T[^A%7CB-2] |\n\n[^A%7CB]: Z.\n\n[^A\\|B]: Y.\n\n[^A%7CB-2]: Note.\n'],
    ['[^%e1%ba%9e%7cb]: Z.\n\n[^ẞ|B]: Note.\n\n| T[^ss\\|b] |\n|---|\n',
      '|= T[^ẞ\\|B] |\n\n[^%e1%ba%9e%7cb]: Z.\n\n[^ẞ\\|B]: Note.\n'],
    ['[^A%7CB-2]: X.\n\n[^A%7CB]: Z.\n\n[^A\\|B]: Y.\n\n[^A|B]: Note.\n\n| T[^a\\|b] |\n|---|\n',
      '|= T[^A%7CB-3] |\n\n[^A%7CB-2]: X.\n\n[^A%7CB]: Z.\n\n[^A\\|B]: Y.\n\n[^A%7CB-3]: Note.\n'],
    ['[^A%7CB]: Z.\n\n[^A\\|B]: Y.\n\n[^A|B]: One.\n\n[^A|B-2]: Two.\n\n| [^a\\|b] [^a\\|b-2] |\n|---|\n',
      '|= [^A%7CB-2] [^A\\|B-2] |\n\n[^A%7CB]: Z.\n\n[^A\\|B]: Y.\n\n[^A%7CB-2]: One.\n\n[^A\\|B-2]: Two.\n'],
  ])('imports %j', (input, expected) => {
    expect(gfm(input)).toBe(expected)
  })
})
