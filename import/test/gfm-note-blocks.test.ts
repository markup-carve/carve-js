import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const imported = (input: string): string => importDocument(input, { from: 'gfm' }).source

const cases: [string, string, string][] = [
  ['separates the paragraphs of a tight item around a note', '- a\n  [^x]: # H\n  b\n- c\n', '- a\n\n  b\n- c\n\n[^x]: = H\n'],
  ['keeps the lines of the later paragraph', '- a\n  [^x]: # H\n  b\n  d\n- c\n', '- a\n\n  b\n  d\n- c\n\n[^x]: = H\n'],
  ['separates them around several notes', '- a\n  [^x]: # H\n  [^y]: # I\n  b\n  [^z]: # J\n  d\n',
    '- a\n\n  b\n\n  d\n\n[^x]: = H\n\n[^y]: = I\n\n[^z]: = J\n'],
  ['separates them in an ordered list and a quote', '> 1. a\n>    [^x]: # H\n>    b\n> 2. c\n', '> . a\n>\n>   b\n> . c\n\n[^x]: = H\n'],
  ['keeps a loose list loose', '- a\n  [^x]: # H\n\n  b\n- c\n', '- a\n\n  b\n\n- c\n\n[^x]: = H\n'],
  ['leaves the next item alone', '- a\n  [^x]: # H\n- c\n', '- a\n- c\n\n[^x]: = H\n'],
  ['ends a nested note at the indent of the outer one', '[^o]: Outer[^x]\n\n    [^x]: > q\n    > r\n\nT[^o]\n',
    'T[^o]\n\n[^o]: Outer[^x]\n\n  > r\n\n[^x]: > q\n'],
  ['continues a nested note at its own indent', '[^o]: Outer[^x]\n\n    [^x]: > q\n\n        > r\n\nT[^o]\n',
    'T[^o]\n\n[^o]: Outer[^x]\n\n[^x]: > q\n\n  > r\n'],
  ['continues the paragraph of a nested note lazily', '[^o]: Outer\n\n    [^x]: q\n    r\n', '[^o]: Outer\n\n[^x]: q\n  r\n'],
  ['reads a later nested note beside the first', '[^o]: Outer\n\n    [^x]: q\n    [^y]: r\n    s\n',
    '[^o]: Outer\n\n[^x]: q\n\n[^y]: r\n  s\n'],
  ['keeps the lines of a note after a note in a quote', '> [^x]: q\n> [^y]: r\n> s\n', '>\n\n[^x]: q\n\n[^y]: r\n  s\n'],
  ['keeps the lines of a list after a note in a quote', '> [^x]: q\n> - r\n>   s\n', '> - r\n>   s\n\n[^x]: q\n'],
]

describe('carve#7486, carve-js#6151: GFM import of the blocks around a note', () => {
  it.each(cases)('%s', (_, input, expected) => {
    expect(imported(input)).toBe(expected)
  })
})
