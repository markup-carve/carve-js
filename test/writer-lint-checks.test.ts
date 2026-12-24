import { expect, it } from 'vitest'
import { formatWithDiagnostics, type Node } from '../src/index.ts'
import { chargeReadback, parseChunk, readbackAhead } from '../src/write-readback.ts'
import { withCoreSources } from '../src/write-extension-source.ts'
import { columnOffset, createWriter } from '../src/write-state.ts'

const WORDS = 'word word word word. '.repeat(120).trim()

function starList(openers: number, tail: string): string {
  return `- ${WORDS}\n\n  ${'*a '.repeat(openers).trim()}${tail}\n\n  end *b\n`
}

// The bracket needs the last level the depth cap has, so the escape of a star there changes what the paragraph reads as.
it.each([
  [198, 2],
  [199, 0],
  [200, 0],
  [201, 2],
])('keeps the lint escapes of a group with %i openers in one paragraph only where they read back', (openers, escapes) => {
  const { source, diagnostics } = formatWithDiagnostics(starList(openers, ' :n[[] x'))
  expect(diagnostics).toEqual([])
  expect(source.match(/\\/g) ?? []).toHaveLength(escapes)
  expect(source.replaceAll('\\', '')).toBe(starList(openers, ' :n[[] x'))
})

it('reads a source once for a readback and the positioned parse behind it, and charges both', () => {
  const w = createWriter(null, false)
  const source = 'a *b* c\n'
  const read = readbackAhead(w, source)
  expect(w.parses).toBe(1)
  expect(parseChunk(w, source, w.linkKeys)).toBe(read)
  const charged = createWriter(null, false)
  chargeReadback(charged, source)
  parseChunk(charged, source, charged.linkKeys)
  expect(w.parses).toBe(charged.parses)
  expect(w.work).toEqual(charged.work)
  expect(parseChunk(w, 'a *c* c\n', w.linkKeys)).not.toBe(read)
})

it('counts a column in code points and stops at the end of the line', () => {
  expect(columnOffset('abc', 2)).toBe(2)
  expect(columnOffset('abc', 9)).toBe(3)
  expect(columnOffset('abc', -1)).toBe(0)
  expect(columnOffset('a😀c', 2)).toBe(3)
  expect(columnOffset('a\ud83dc', 2)).toBe(2)
})

it('copies nothing for a tree without an extension source', () => {
  const tree: Node = { type: 'paragraph', children: [{ type: 'text', value: 'a' }] }
  expect(withCoreSources(tree, { abbreviations: new Map(), linkKeys: new Set() })).toBeUndefined()
})
