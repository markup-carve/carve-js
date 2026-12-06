import { describe, expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

describe('Stage B writer repairs', () => {
  it('C2-W-088: a star before a nonbreaking space is not a potential opener (#6571)', () => {
    expect(format('*\\ \\*"*')).toBe('*\\ \\*"*\n')
  })


})
