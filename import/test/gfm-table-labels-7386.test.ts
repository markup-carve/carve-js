import { describe, expect, it } from 'vitest'
import { importDocument } from '../../public/formats.ts'

const gfm = (source: string): string => importDocument(source, { from: 'gfm' }).source

describe('GFM table labels after paragraph-ending lines (carve#7386)', () => {
  it('resolves the escaped-pipe call in quoted, listed and top-level tables', () => {
    expect(gfm('[^a|b]: Note.\n\n> | T[^a\\|b] |\n> |---|\n')).toBe('> |= T[^a%7Cb] |\n\n[^a%7Cb]: Note.\n')
    expect(gfm('[^a|b]: Note.\n\n- | T[^a\\|b] |\n  |---|\n')).toBe('- |= T[^a%7Cb] |\n\n[^a%7Cb]: Note.\n')
    expect(gfm('[^a|b]: Note.\n\n| T[^a\\|b] |\n|---|\n')).toBe('|= T[^a%7Cb] |\n\n[^a%7Cb]: Note.\n')
  })

  it('sees a footnote definition that interrupts a paragraph (REG-RS5181)', () => {
    expect(gfm('Para[^a|b]\n[^a|b]: Note.\n\n| T[^a\\|b] |\n|---|\n'))
      .toBe('Para[^a%7Cb]\n\n|= T[^a%7Cb] |\n\n[^a%7Cb]: Note.\n')
    expect(gfm('> P[^a|b]\n> [^a|b]: Note.\n\n| T[^a\\|b] |\n|---|\n'))
      .toBe('> P[^a%7Cb]\n\n|= T[^a%7Cb] |\n\n[^a%7Cb]: Note.\n')
  })

  it('keeps an indented definition-shaped paragraph line as text (carve#8246)', () => {
    expect(gfm('Para\n    [^a|b]: fake\n\n| T[^a\\|b] |\n|---|\n\n[^a\\|b]: Real\n'))
      .toBe('Para\n\\[^a|b]: fake\n\n|= T[^a\\|b] |\n\n[^a\\|b]: Real\n')
  })

  it('keeps a call on an indented paragraph line that names the real definition', () => {
    expect(gfm('Para\n    [^a|b]: fake\n\n[^a|b]: real\n\n| T[^a\\|b] |\n|---|\n'))
      .toBe('Para\n[^a%7Cb]: fake\n\n|= T[^a%7Cb] |\n\n[^a%7Cb]: real\n')
  })

  it('sees a definition after a thematic break or a setext underline', () => {
    expect(gfm('---\n[^a|b]: Note.\n\n| [^a\\|b] |\n|---|\n')).toBe('***\n\n|= [^a%7Cb] |\n\n[^a%7Cb]: Note.\n')
    expect(gfm('***\n[a|b]: /u\n\n| [t][a\\|b] |\n|---|\n')).toBe('***\n\n|= [t](/u) |\n\n[a|b]: /u\n')
    expect(gfm('H\n===\n[a|b]: /u\n\n| [t][a\\|b] |\n|---|\n')).toBe('= H\n\n|= [t](/u) |\n\n[a|b]: /u\n')
  })

  it('keeps a link definition that follows a paragraph or a note body as text', () => {
    expect(gfm('P\n[a|b]: /u\n\n| [t][a\\|b] |\n|---|\n')).toBe('P\n[a|b]: /u\n\n|= \\[t]\\[a\\|b] |\n')
    expect(gfm('[^x]: N\n[a|b]: /u\n\n| [t][a\\|b] |\n|---|\n')).toBe('|= \\[t]\\[a\\|b] |\n\n[^x]: N\n  [a|b]: /u\n')
  })

  it('sees a link definition after a note body that is a heading or a break', () => {
    expect(gfm('[^x]: # H\n[a|b]: /u\n\n| [t][a\\|b] |\n|---|\n')).toBe('|= [t](/u) |\n\n[^x]: = H\n\n[a|b]: /u\n')
    expect(gfm('[^x]: ***\n[a|b]: /u\n\n| [t][a\\|b] |\n|---|\n')).toBe('|= [t](/u) |\n\n[^x]: ***\n\n[a|b]: /u\n')
  })
})
