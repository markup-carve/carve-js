import { expect, it } from 'vitest'
import { format, parse } from '../src/index.ts'
import { checkWriter, referenceForm } from './support/writer-checks.ts'

it.each([
  'z ```a[\\`\\`a][]a``',
  'q ```a[\\`\\`a][]a``',
  'z ```a[\\`\\`a][]a`` *b*',
])('C2-W-075: the reference gate preserves an authored collapsed key in %j', (input) => {
  const written = format(input)
  expect(written).toBe(`${input}\n`)
  expect(referenceForm(written, parse(input))).toEqual({ form: written })
  expect(checkWriter(input)).toBeNull()
})

it.each([
  '# ``a[\\`a]()a`',
  '## ``a[\\`a]()a`',
  '> # ``a[\\`a]()a`',
  '- a\n``a[\\`a]()a`',
  '- a\n- ``a[\\`a]()a`',
  '1. a\n``a[\\`a]()a`',
  'a. a\n``a[\\`a]()a`',
  '- a\n  - b\n``a[\\`a]()a`',
  '- # ``a[\\`a]()a`',
])('C2-W-088: the gate recognizes an authored fallback after block framing in %j', (input) => {
  expect(checkWriter(input)).toBeNull()
})
