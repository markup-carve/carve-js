// Port of the 0.1.14 assertion in tests/a_djot_table_caption_and_an_empty_note_body_survive_import.rs.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('Djot authored footnote keys', () => {
  it('keeps the authored key on both the reference and definition (carve#7109)', () => {
    const result = importDocument('x[^a]\n\n[^a]: y\n', { from: 'djot' })
    expect(result.source).toBe('x[^a]\n\n[^a]: y\n')
    expect(result.diagnostics).toEqual([])
  })

  it('keeps keys across repeated references and out-of-order definitions', () => {
    const result = importDocument('a[^beta] b[^alpha] c[^beta]\n\n[^alpha]: A\n\n[^beta]: B\n', { from: 'djot' })
    expect(result.source).toContain('a[^beta] b[^alpha] c[^beta]')
    expect(result.source).toContain('[^beta]: B')
    expect(result.source).toContain('[^alpha]: A')
    expect(result.diagnostics).toEqual([])
  })
})
