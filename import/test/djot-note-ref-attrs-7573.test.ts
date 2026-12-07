import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('Djot note-reference attributes survive the HTML bridge (carve#7573)', () => {
  it('keeps authored role and data-footnote-ref on repeated references', () => {
    const input = 'a[^1]{role=note} b[^1]{data-footnote-ref=q}\n\n[^1]: one\n'
    const result = importDocument(input, { from: 'djot' })
    expect(result.source).toBe(input)
    expect(result.diagnostics).toEqual([])
  })

  it('keeps authored href while generated note links still reach the definition', () => {
    const input = 'a[^1]{href="#q"} b[^1]{class=x}\n\n[^1]: one\n'
    expect(importDocument(input, { from: 'djot' }).source).toBe('a[^1]{href=#q} b[^1]{.x}\n\n[^1]: one\n')
  })

  it('keeps authored values in quote and list containers', () => {
    const input = '> a[^1]{role=note}\n\n- b[^1]{data-footnote-ref=q}\n\n[^1]: one\n'
    const source = importDocument(input, { from: 'djot' }).source
    expect(source).toContain('[^1]{role=note}')
    expect(source).toContain('[^1]{data-footnote-ref=q}')
  })

  it('does not consume an authored attribute whose name resembles the carrier', () => {
    const input = 'a[^1]{role=note data-carve-djot-note-attr-role=mine}\n\n[^1]: one\n'
    const source = importDocument(input, { from: 'djot' }).source
    expect(source).toContain('role=note')
    expect(source).toContain('data-carve-djot-note-attr-role=mine')
  })

  it('keeps a colliding key written with uppercase ASCII letters', () => {
    const source = importDocument('a[^1]{ROLE=note}\n\n[^1]: one\n', { from: 'djot' }).source
    expect(source).toContain('[^1]{role=note}')
  })
})
