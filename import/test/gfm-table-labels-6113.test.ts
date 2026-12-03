import { describe, expect, it } from 'vitest'
import { importDocument } from '../../public/formats.ts'

const gfm = (source: string): string => importDocument(source, { from: 'gfm' }).source
const TABLE = '\n[^a|b]: Note.\n\n| T[^a\\|b] |\n|---|\n'
const RESOLVED = '\n|= T[^a%7Cb] |\n\n[^a%7Cb]: Note.\n'

describe('GFM table labels behind code (carve-js#6113)', () => {
  it('ends an unclosed fence with its quote', () => {
    expect(gfm('> ```\n> x\n' + TABLE)).toBe('> ```\n> x\n> ```\n' + RESOLVED)
  })

  it('reads a fence that opens on a list marker line', () => {
    expect(gfm('- ```\n  x\n  ```\n' + TABLE)).toBe('- ```\n  x\n  ```\n' + RESOLVED)
  })

  it('opens no fence at ticks indented by spaces or a tab', () => {
    expect(gfm('    ```\n' + TABLE)).toBe('````\n```\n````\n' + RESOLVED)
    expect(gfm('\t```\n' + TABLE)).toBe('````\n```\n````\n' + RESOLVED)
  })

  it('opens no code span at an escaped backtick', () => {
    expect(gfm('[^a|b]: Note.\n\n| \\`[^a\\|b]` |\n|---|\n')).toBe('|= \\`[^a%7Cb]\\` |\n\n[^a%7Cb]: Note.\n')
  })

  it('pairs no backticks across blocks or cells', () => {
    expect(gfm('x ` y\n' + TABLE.replace('T[^a\\|b]', 'T[^a\\|b] `'))).toContain('|= T[^a%7Cb] ')
    expect(gfm('[^a|b]: Note.\n\n| x ` | T[^a\\|b] ` |\n|---|---|\n')).toContain('T[^a%7Cb]')
  })

  it('counts the lines of a source with a lone carriage return or a byte order mark', () => {
    expect(gfm('p\rq\n\n```\nx\n```\n' + TABLE)).toContain(RESOLVED)
    expect(gfm('\uFEFF```\nx\n```\n' + TABLE)).toContain(RESOLVED)
  })

  it('leaves a definition and a table inside code alone', () => {
    const code = '```\n[^a|b]: Note.\n\n| T[^a\\|b] |\n|---|\n```\n'
    expect(gfm(code)).toBe(code)
  })
})
