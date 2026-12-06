import { describe, expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

describe('Stage B writer repairs', () => {
  it('C2-W-088: a star before a nonbreaking space is not a potential opener (#6571)', () => {
    expect(format('*\\ \\*"*')).toBe('*\\ \\*"*\n')
  })

  it('C2-W-088: a quoted brace value keeps the backslash that shields its table pipe (#6721)', () => {
    const tree = parse('{table}\n```csv\n{k="a\\|b"} x\n```')
    const written = writeWithDiagnostics(tree)
    expect(written.source).toBe('|= {k="a\\|b"} x |\n')
    expect(written.diagnostics).toEqual([])
    expect(treesEqual(parse(written.source), tree)).toBe(true)

    const longer = parse('{table}\n```csv\n{k="a\\\\\\|b"} x\n```')
    const longerWritten = writeWithDiagnostics(longer)
    expect(longerWritten.diagnostics).toEqual([])
    expect(treesEqual(parse(longerWritten.source), longer)).toBe(true)
  })

  it('C2-W-125: a text backtick before a code span leaves an unpaired later run bare (#5256)', () => {
    expect(format('a \\``x` `q')).toBe('a \\``x` `q\n')
  })

  it('C2-W-146: a caret behind the caption mark stays bare (#6167)', () => {
    expect(format('![x](i)\n^ \\^ a* \\*{#i} b* c')).toBe('![x](i)\n^ ^ a* \\*{#i} b* c\n')
  })


})
