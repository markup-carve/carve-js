import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual } from '../src/index.ts'

const cases = [
  ['\\{a}{b}\n{c} y\n', '\\{a}{b}\n\\{c} y\n'],
  ['\\{.lead}{#first}{flag}\n{.next} text\n{tail} end\n',
    '\\{.lead}{#first}{flag}\n\\{.next} text\n\\{tail} end\n'],
  ['\\{.a}{b}\n{c} y\n', '\\{.a}{b}\n\\{c} y\n'],
  ['\\{.a}{b}\n\\{.c}{d}\n{e} x\n', '\\{.a}{b}\n\\{.c}{d}\n\\{e} x\n'],
] as const

describe('C2-W-088: a glued attribute line reports the brace line kind', () => {
  it.each([false, true])('escapes every brace line in the paragraph, normalize=%s', (normalize) => {
    for (const [source, expected] of cases) {
      const written = formatWithDiagnostics(source, { normalize })
      expect(written.diagnostics).toEqual([])
      expect(written.source).toBe(expected)
      expect(treesEqual(parse(written.source), parse(source))).toBe(true)
      expect(formatWithDiagnostics(written.source, { normalize }).source).toBe(expected)
    }
  })
})
