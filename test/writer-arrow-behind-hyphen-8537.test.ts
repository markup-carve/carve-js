import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

const paths = (diagnostics: readonly { code: string, path?: string }[]) => diagnostics.map(({ code, path }) => `${code} ${path}`)

/** The tree without positions, so that two spellings of one tree compare equal. */
const tree = (source: string): unknown =>
  JSON.parse(JSON.stringify(parse(source).children, (key, value: unknown) => key === 'pos' ? undefined : value))

describe('C2-W-090: text that joins the sign behind it to a longer run (carve#8537)', () => {
  it.each([
    ['\\---->', '\\---->'],
    ['a\\---->b', 'a\\---->b'],
    ['\\----> \\---->', '\\----> \\---->'],
    ['\\====>', '\\====>'],
    ['\\<----', '\\<----'],
    ['<\\----', '<\\----'],
    ['<\\---->', '<\\---->'],
    ['\\-\\--->', '-\\--->'],
    ['\\-\\-\\--->', '-\\-\\--->'],
    ['\\-\\-\\-\\--->', '-\\--\\--->'],
    ['=\\===>', '=\\===>'],
    ['\\---->\\-', '\\---->-'],
    ['- *x \\---->*', '- *x \\---->*'],
    ['| \\----> |', '| \\----> |'],
    ['::: |\n\\---->\n:::', '::: |\n\\---->\n:::'],
  ])('writes the tree of %j without its source', (input, expected) => {
    const result = writeWithDiagnostics(parse(input))
    expect(result).toEqual({ source: writtenAs(`${expected}\n`), diagnostics: [] })
    expect(tree(result.source)).toEqual(tree(input))
  })

  it('keeps the arrow beside an alt text that has no spelling', () => {
    const input = '\\---->\n![x\r\r\ny](u)'
    for (const result of [formatWithDiagnostics(input), writeWithDiagnostics(parse(input))]) {
      expect(result.source).toBe('\\---->\n![x\r\ny](u)\n')
      expect(paths(result.diagnostics)).toEqual(['field-unspellable /children/0/children/3/alt'])
    }
  })

  it('keeps the arrow beside a literal backslash before a lost CR', () => {
    const input = '\\---->\nx\\\r'
    for (const result of [formatWithDiagnostics(input), writeWithDiagnostics(parse(input))]) {
      expect(result.source).toBe('\\---->\nx\\\\\r\n')
      expect(paths(result.diagnostics)).toEqual(['field-unspellable /children/0/children/3/value'])
    }
  })

  it('writes the hyphens left before the escaped one as text beside a loss', () => {
    const result = writeWithDiagnostics(parse('\\-\\-\\-\\---->\n![x\r\r\ny](u)'))
    expect(result.source).toBe('-\\--\\---->\n![x\r\ny](u)\n')
    expect(paths(result.diagnostics)).toEqual(['field-unspellable /children/0/children/3/alt'])
  })

  it('leaves an authored spelling that reads back as it is (C2-W-146)', () => {
    for (const source of ['^ \\---->\n', '::: |\n| \\---->\n:::\n', '\\-\\--->\n']) {
      expect(formatWithDiagnostics(source)).toEqual({ source, diagnostics: [] })
    }
  })
})
