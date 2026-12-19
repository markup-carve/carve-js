import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { generateWriterTables } from '../scripts/generate-writer-tables.ts'
import {
  BRACKETED, BRACKET_CLOSE, BRACKET_OPEN, BRACKET_PREFIXES, isBracketCode, isBracketMark,
  isBracketPrefix, isBracketPrefixCode, isBracketTail, joinsMarkup, SHORTCUT_TAIL,
} from '../src/write-tables.ts'

describe('C2-W-094 bracket positions', () => {
  it('uses the same opener and closer for text, code units and byte scans', () => {
    for (let code = 0; code < 128; code++) {
      const char = String.fromCharCode(code)
      expect(isBracketCode(code)).toBe(isBracketMark(char))
      expect(isBracketPrefixCode(code)).toBe(isBracketPrefix(char))
      expect(isBracketTail(code)).toBe(SHORTCUT_TAIL.test(char) || char === '{')
    }
    expect(isBracketTail(undefined)).toBe(false)
    expect(isBracketPrefix(undefined)).toBe(false)
    expect(isBracketPrefix('')).toBe(false)
    expect([...BRACKETED].sort()).toEqual(['inline_extension', 'inline_footnote', 'link', 'span'])
  })

  it('distinguishes a joined bracket from a joined backtick when a tree node supplies the opener', () => {
    for (const prefix of BRACKET_PREFIXES) {
      expect(joinsMarkup(prefix, BRACKET_OPEN)).toBe(true)
      expect(joinsMarkup(prefix, BRACKET_CLOSE)).toBe(false)
      expect(joinsMarkup(prefix, '`')).toBe(false)
    }
    expect(joinsMarkup('$', '`')).toBe(true)
    expect(joinsMarkup('$', BRACKET_OPEN)).toBe(false)
  })

  it('projects changes to the link tail from the parser data', () => {
    const withTail = (opener: string, closer?: string) => generateWriterTables(file => {
      const data = readFileSync(new URL('../data/' + file, import.meta.url), 'utf8')
      if (file !== 'inline-atoms.json') return data
      const copy = JSON.parse(data) as { atoms: { name: string, opener?: string, closer?: string }[] }
      const tail = copy.atoms.find(atom => atom.name === 'link_tail')!
      tail.opener = opener
      if (closer) tail.closer = closer
      else delete tail.closer
      return JSON.stringify(copy)
    })
    expect(() => withTail('<', '>')).toThrow('collides with an inline resolver')
    expect(() => withTail('?')).toThrow('Missing bracket data for link_tail')
    expect(() => withTail('?', ';')).toThrow('must share the trademark resolver')
    const generated = withTail('(', ';')
    expect(generated).toContain('export const TAIL_OPEN = "("')
    expect(generated).toContain('export const LINK_CLOSE = 59')
    expect(generated).toContain('export const SHORTCUT_TAIL = /^[\\(')
  })
})
