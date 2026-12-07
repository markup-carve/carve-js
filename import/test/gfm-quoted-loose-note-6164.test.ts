import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('carve-js#6164: quoted lists after footnotes', () => {
  it('keeps the blank line that makes the list loose', () => {
    expect(importDocument('> - a\n>   [^x]: # H\n>\n>   b\n> - c\n', { from: 'gfm' }).source)
      .toBe('> - a\n>\n>   b\n>\n> - c\n\n[^x]: = H\n')
  })

  it('handles CR-only lines and consecutive notes', () => {
    const source = '> - a\n>   [^x]: # H\n>\n>   [^y]: # J\n>   b\n> - c\n'
    const expected = '> - a\n>\n>   b\n>\n> - c\n\n[^x]: = H\n\n[^y]: = J\n'
    expect(importDocument(source, { from: 'gfm' }).source).toBe(expected)
    expect(importDocument(source.replaceAll('\n', '\r'), { from: 'gfm' }).source).toBe(expected)
  })

  it('keeps consecutive notes without a blank line tight', () => {
    expect(importDocument('> - a\n>   [^x]: # H\n>   [^y]: # J\n>   b\n> - c\n', { from: 'gfm' }).source)
      .toBe('> - a\n>\n>   b\n> - c\n\n[^x]: = H\n\n[^y]: = J\n')
  })

  it('does not count a blank line inside the note as list spacing', () => {
    const source = '> - a\n>   [^x]: # H\n>\n>       second\n>   # Outside\n>   b\n> - c\n'
    expect(importDocument(source, { from: 'gfm' }).source)
      .toBe('> - a\n>\n>   = Outside\n>\n>   b\n> - c\n\n[^x]: = H\n\n  second\n')
  })
})
