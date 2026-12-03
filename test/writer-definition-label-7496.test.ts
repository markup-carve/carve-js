import { describe, expect, it } from 'vitest'
import { format, parse, render, treesEqual, writeWithDiagnostics } from '../src/index.ts'

describe('C2-W-055, C2-W-056: the label of a definition keeps its key (carve#7496)', () => {
  it.each([
    '[t][ ^x]\n\n[ ^x]: /o\n',
    '![t][ ^x]\n\n{.c}\n[ ^x]: /o "T"\n',
    '[ ^x][]\n\n[ ^x]: /o\n',
    '[t][ @x]\n\n[@x]: /o\n',
    '[t][a\\ ]\n\n[a\\ ]: /o\n',
    '[t][ ^x\\ ]\n\n[ ^x\\ ]: /o\n',
    '[t][a\\\\]\n\n[a\\\\]: /o\n',
    'x[^a\\ ]\n\n[^a\\ ]: n\n',
    'x[^a\\\\]\n\n[^a\\\\]: n\n',
  ])('returns %j unchanged', (source) => {
    expect(format(source)).toBe(source)
  })

  it('keeps the tree for each key a label can hold', () => {
    const atoms = ['^', '\\', 'x', ' ']
    const keys = atoms.flatMap((a) => atoms.flatMap((b) => atoms.flatMap((c) => [`${a}${b}${c}`, ` ${a}${b}${c} `])))
    for (const key of keys) {
      for (const source of [`[t][${key}]\n\n[${key}]: /o\n`, `x[^${key}]\n\n[^${key}]: n\n`]) {
        const tree = parse(source)
        const written = writeWithDiagnostics(tree)
        expect(written.diagnostics, source).toEqual([])
        expect(treesEqual(parse(written.source), tree), source).toBe(true)
        expect(render(format(source)), source).toBe(render(source))
      }
    }
  })
})
