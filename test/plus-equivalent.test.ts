// spec/0.2/conformance/equivalent.json (C2-B-253): a plus form and its plus-free form parse to one tree once
// `pos`, `segments` and `srcByteLength` are dropped from both.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { encodeTree, parse, type ParseOptions } from '../src/index.ts'
import { expectHeld, type Holds } from '../scripts/holds.ts'
import { plusForms, plusFree } from '../src/plus-free.ts'

interface EquivalentCase { id: string, input: string, equivalentInput: string, options: ParseOptions, why: string }

/** The cases the parser does not pass yet, each with its ticket. */
const HELD: Holds = new Map([
  ['EQ-85', 'carve#8586: a task box below a marker-line plus is read as text'],
  ['EQ-86', 'carve#8586: a task box below a marker-line plus is read as text'],
])

const DROPPED = new Set(['pos', 'segments', 'srcByteLength'])

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => !DROPPED.has(key)).map(([key, entry]) => [key, strip(entry)]))
}

function treeOf(source: string, options: ParseOptions): unknown {
  return strip(JSON.parse(encodeTree(parse(source, options))) as unknown)
}

const file = join(import.meta.dirname, '..', 'data', 'conformance', 'equivalent.json')
const cases = (JSON.parse(readFileSync(file, 'utf8')) as { cases: EquivalentCase[] }).cases

describe('equivalent inputs of the specification', () => {
  for (const entry of cases) {
    it(`${entry.id}: ${entry.why}`, () => {
      expectHeld(entry.id, HELD, () => {
        expect(treeOf(entry.input, entry.options)).toEqual(treeOf(entry.equivalentInput, entry.options))
      })
    })
  }
})

describe('C2-B-252: the plus-free form of an effective plus form is the exact D\' of the specification', () => {
  for (const entry of cases.filter((item) => plusForms(item.input).some((form) => form.regionEnd >= 0))) {
    it(entry.id, () => {
      expect(plusFree(entry.input)).toBe(entry.equivalentInput)
    })
  }
})
