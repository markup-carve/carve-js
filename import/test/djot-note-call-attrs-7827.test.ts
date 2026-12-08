import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('keeps each note call attribute when its definition moves out of a list (carve#7827)', () => {
  const input = '- [^n]: [^m]{role=inside}\n- after[^m]{role=outside}\n\n[^m]: note\n'
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe('- %%\n- after[^m]{role=outside}\n\n[^n]: [^m]{role=inside}\n\n[^m]: note\n')
  expect(result.diagnostics).toEqual([])
})

it.each([
  ['a block quote', '> [^n]: [^m]{href=a}\n>\n> y[^m]{href=b}\n\n[^m]: note\n', '> y[^m]{href=b}\n\n[^n]: [^m]{href=a}\n\n[^m]: note\n'],
  ['a div', '::: d\n[^n]: [^m]{#i1}\n\ny[^m]{#i2}\n:::\n\n[^m]: note\n', '::: d\ny[^m]{#i2}\n:::\n\n[^n]: [^m]{#i1}\n\n[^m]: note\n'],
  ['a list with a bare later call', '- [^n]: [^m]{role=inside}\n- after[^m]\n\n[^m]: note\n',
    '- %%\n- after[^m]\n\n[^n]: [^m]{role=inside}\n\n[^m]: note\n'],
])('keeps note call attributes on a definition moved out of %s', (_name, input, expected) => {
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe(expected)
  expect(result.source).not.toContain('data-carve-call-at')
  expect(result.diagnostics).toEqual([])
})

it('keeps an authored attribute that spells the internal call marker', () => {
  const input = '- [^n]: [^m]{role=inside}\n- after[^m]{role=outside} [x](u){data-carve-call-at=keep}\n\n[^m]: note\n'
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe('- %%\n- after[^m]{role=outside} [x](u){data-carve-call-at=keep}\n\n[^n]: [^m]{role=inside}\n\n[^m]: note\n')
  expect(result.diagnostics).toEqual([])
})
