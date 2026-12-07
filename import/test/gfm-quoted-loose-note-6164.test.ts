import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('carve-js#6164: quoted lists after footnotes', () => {
  it('keeps the blank line that makes the list loose', () => {
    expect(importDocument('> - a\n>   [^x]: # H\n>\n>   b\n> - c\n', { from: 'gfm' }).source)
      .toBe('> - a\n>\n>   b\n>\n> - c\n\n[^x]: = H\n')
  })
})
