import { expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

it('C2-W-011: an escaped caret and brace in superscript remain spellable', () => {
  const source = String.raw`{^\^\{\^\\{\^\{x^}`
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
})

it('C2-W-088: repeated braced openers use authored fallback after the bounded candidate fails', () => {
  const source = String.raw`{^\^\{\^\\{\^\{x\^\{\^\\{\^\{y^}`
  const tree = parse(source)
  expect(writeWithDiagnostics(tree).diagnostics.map((entry) => entry.code)).toContain('structure-unspellable')
  const written = formatWithDiagnostics(source)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(formatWithDiagnostics(written.source).source).toBe(written.source)
})

it('C2-W-010: many repeated escaped openers are repaired within the linear work budget', () => {
  const source = `{^${String.raw`\^\{\^\\{\^\{x`.repeat(2048)}^}`
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
}, 20_000)
