import { describe, expect, it } from 'vitest'
import { parse, treesEqual, write } from '../src/index.ts'
import type { DocumentNode } from '../src/ast-nodes.ts'

function withoutPositions<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutPositions) as T
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'pos').map(([key, item]) => [key, withoutPositions(item)])) as T
}

function writeTree(source: string): string {
  return write(withoutPositions(parse(source)) as DocumentNode)
}

describe('C2-W-088, C2-W-125 row five: an owner closer a bulk escape frees (carve-js#6436)', () => {
  it.each([
    ['- \\{^{^^{^^}^^}^}', '- \\{^{^^\\{^\\^}^^}^}\n'],
    ['\\{^{^^{^^}^^}^}', '\\{^{^^\\{^\\^}^^}^}\n'],
    ['\\{,{,,{,,},,},}', '\\{,{,,\\{,\\,},,},}\n'],
    ['> \\{+{++{++}++}+}', '> \\{+{++\\{+\\+}++}+}\n'],
  ])('writes the supplied tree of %j in the bulk candidate', (source, expected) => {
    const written = writeTree(source)
    expect(written).toBe(expected)
    expect(treesEqual(parse(written), parse(source))).toBe(true)
  })
})
