import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('Markdown inline footnotes (carve-js#6129)', () => {
  it('writes an inline note as a reference and paragraph definition', () => {
    expect(markdown('a^[n] b')).toBe('a[^1] b\n\n[^1]: n\n')
  })

  it('skips keys already used by reference definitions', () => {
    expect(markdown('a[^1] b^[inline]\n\n[^1]: reference')).toBe(
      'a[^1] b[^2]\n\n[^2]: inline\n[^1]: reference\n')
    expect(markdown('a^[first] b^[second]\n\n[^2]: reserved')).toBe(
      'a[^1] b[^3]\n\n[^1]: first\n[^3]: second\n[^2]: reserved\n')
  })

  it('reserves the key of an unresolved reference', () => {
    expect(markdown('a^[n] b[^1]')).toBe('a[^2] b\\[^1\\]\n\n[^2]: n\n')
  })

  it('writes two inline definitions in document order', () => {
    expect(markdown('a^[one] b^[two]')).toBe('a[^1] b[^2]\n\n[^1]: one\n[^2]: two\n')
  })

  it('keeps emphasis inside the definition', () => {
    expect(markdown('a^[an /emphasized/ note]')).toBe('a[^1]\n\n[^1]: an *emphasized* note\n')
  })

  it('writes an inline note inside a reference definition', () => {
    expect(markdown('a[^n]\n\n[^n]: outer ^[inner]')).toBe(
      'a[^n]\n\n[^n]: outer [^1]\n[^1]: inner\n')
  })

  it('keeps definition order when a reference definition precedes the paragraph', () => {
    expect(markdown('[^n]: reference\n\na^[inline] b[^n]')).toBe(
      'a[^1] b[^n]\n\n[^n]: reference\n[^1]: inline\n')
  })

  it('writes the definition of a note in a container title', () => {
    expect(markdown('::: note "T *b ^[n *s*]*"\nBody\n:::')).toBe('**T b [^1]**\n\nBody\n\n[^1]: n **s**\n')
  })

  it('escapes a colon after a note at a line start, which GFM reads as a definition', () => {
    expect(markdown('^[d]: u')).toBe('[^1]\\: u\n\n[^1]: d\n')
    expect(markdown('a\n^[d]: u')).toBe('a\n[^1]\\: u\n\n[^1]: d\n')
    expect(markdown('a ^[d]: u')).toBe('a [^1]: u\n\n[^1]: d\n')
    expect(markdown('b\n[^a]: u\n\n[^a]: x')).toBe('b\n[^a]\\: u\n\n[^a]: x\n')
    expect(markdown('a[^a]\n\n[^a]: ^[q]: u')).toBe('a[^a]\n\n[^a]: [^1]\\: u\n[^1]: q\n')
  })
})
