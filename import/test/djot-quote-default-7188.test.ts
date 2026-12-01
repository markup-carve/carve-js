import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const text = (input: string): string => importDocument(input, { from: 'djot' }).source

it('gives each Djot import the quotes it gives alone, whatever was imported before (carve#7188)', () => {
  const double = text('b"')
  const single = text('b\'')
  expect(double).toBe('b“\n')
  expect(single).toBe('b’\n')
  expect(text('a"}')).toBe('a”\n')
  expect(text('{\'a')).toBe('‘a\n')
  expect(text('b"')).toBe(double)
  expect(text('b\'')).toBe(single)
})

it('applies an explicit quote marker to its own quote only (carve#7188, jgm/djot.js 6208947)', () => {
  expect(text('He said "hello"}\n\nLater an unmatched "quote here.')).toBe('He said “hello”\n\nLater an unmatched “quote here.\n')
  expect(text('{\'a b\'')).toBe('‘a b’\n')
})
