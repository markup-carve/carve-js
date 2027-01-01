// C2-I-102, C2-W-160: a hard break that ends the label of a leaf extension keeps its one-line form.
import { describe, expect, it } from 'vitest'
import { format, parse, writeWithDiagnostics } from '../public/index.ts'

describe('a hard break at the end of a leaf label', () => {
  it.each([
    ['behind text', '::foo[a\\ ]\n'],
    ['alone', '::foo[\\ ]\n'],
    ['behind a reference', '::foo[[a][none]\\ ]\n'],
    ['with attributes', '::foo[a\\ ]{#i .k}\n'],
    ['behind another break', '::foo[a\\ b\\ ]\n'],
    ['in a quote', '> ::foo[a\\ ]\n'],
    ['behind a backslash', '::foo[a\\\\\\ ]\n'],
    ['in a hard-break block', '::: \\\n::foo[a\\ ]\n:::\n'],
    ['behind a backslash in a hard-break block', '::: \\\n::foo[a\\\\\\ b\\ ]\n:::\n'],
  ])('stays on its line: %s', (_name, source) => {
    const { source: written, diagnostics } = writeWithDiagnostics(parse(source))
    expect({ written, diagnostics }).toEqual({ written: source, diagnostics: [] })
    expect(format(source)).toBe(source)
  })
})
