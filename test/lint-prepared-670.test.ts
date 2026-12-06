import { expect, it } from 'vitest'
import { parseWithDiagnostics } from '../src/api.ts'
import { lint, prepareLint } from '../public/index.ts'
import type { PreparedLint } from '../public/index.ts'

it('exposes the parse record on a prepared lint handle', () => {
  for (const source of [
    '= Title\n\nSee [missing][].\n',
    '::: note\nUnclosed\n',
    '|= Name |= Value |\n| a | b |\n',
    '{aligns=left,x}\n|={>} A |= B |\n| a | b |\n',
    '|= a |= b |= c |\n|  |  |  |\n',
  ]) {
    const prepared = prepareLint(source)
    const { document, diagnostics, suppressedDiagnostics } = prepared
    expect({ tree: document, diagnostics, suppressedDiagnostics }).toEqual(parseWithDiagnostics(source))
    expect(lint(prepared)).toEqual(lint(source))
  }
})

it('keeps exposed parse findings independent of lint state', () => {
  const source = '::: note\nUnclosed\n'
  const prepared: PreparedLint = prepareLint(source)
  const expected = lint(source)
  expect(prepared.diagnostics.length).toBeGreaterThan(0)
  prepared.diagnostics[0]!.code = 'duplicate-id'
  prepared.diagnostics.length = 0
  expect(lint(prepared)).toEqual(expected)
})

it('does not expose a false no-resolver warning when includes are configured', () => {
  const source = '{{ child.crv }}\n'
  const options = { includes: { resolver: ({ path }: { path: string }) => ({ text: 'Child.\n', id: path }) } }
  const prepared = prepareLint(source, options)
  expect(prepared.diagnostics.map((entry) => entry.code)).not.toContain('include-no-resolver')
  expect(lint(prepared)).toEqual(lint(source, options))
})

it('does not count filtered include warnings as suppressed', () => {
  const source = Array.from({ length: 101 }, (_, index) => `{{ child-${index}.crv }}`).join('\n\n')
  const options = { includes: { resolver: ({ path }: { path: string }) => ({ text: 'Child.\n', id: path }) } }
  expect(prepareLint(source).suppressedDiagnostics).toBe(1)
  const prepared = prepareLint(source, options)
  expect(prepared.diagnostics).toEqual([])
  expect(prepared.suppressedDiagnostics).toBe(0)
})

it('keeps no-resolver warnings when includes is null', () => {
  const source = '{{ child.crv }}\n'
  const prepared = prepareLint(source, { includes: null })
  expect(prepared.diagnostics.map((entry) => entry.code)).toEqual(['include-no-resolver'])
  expect(lint(prepared)).toEqual(lint(source, { includes: null }))
  expect(lint(prepared).map((entry) => entry.code)).toContain('include-no-resolver')
})
