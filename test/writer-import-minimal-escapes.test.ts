import { expect, it } from 'vitest'
import { parseTree, writeWithDiagnostics } from '../src/index.ts'

it('keeps a hyphen bare after an escaped footnote-shaped opener', () => {
  const tree = parseTree('\\[^x]: - text\n').document
  const written = writeWithDiagnostics(tree)
  expect(written.source).toBe('\\[^x]: - text\n')
  expect(written.diagnostics).toEqual([])
})

it('repairs a bracket run that would otherwise read as a link', () => {
  const tree = parseTree('\\[text]\\[\\[l](u) m] z\n').document
  const written = writeWithDiagnostics(tree)
  expect(written.source).toBe('\\[text]\\[\\[l](u) m] z\n')
  expect(written.diagnostics).toEqual([])
})
