// carve-js#5834: ports the last case of the 0.1.17 test `test/markdown-image-alt-text.test.ts`, which capped the
// retained Markdown export losses with `maxRenderLosses`. 0.2 names the cap `maxLosses` (U-422, C2-H-205).
import { describe, expect, it } from 'vitest'
import { parse } from '../public/index.ts'
import { CarveExportError, toAnsi, toMarkdown, toPlainText } from '../public/export.ts'
import { CarveOptionError } from '../src/options.ts'

const source = 'a ![**alt** _x_](u) `one`{=latex} and `two`{=typst}\n'

function thrown(run: () => unknown): CarveExportError {
  try { run() } catch (error) {
    if (error instanceof CarveExportError) return error
    throw error
  }
  throw new Error('no CarveExportError')
}

describe('maxLosses on the exports (carve-js#5834)', () => {
  for (const [name, write] of [['markdown', toMarkdown], ['plain', toPlainText], ['ansi', toAnsi]] as const) {
    it(`${name}: keeps the first maxLosses losses and counts the rest, with the same output`, () => {
      const document = parse(source)
      const full = write(document)
      expect(full.diagnostics.map((entry) => entry.code)).toEqual(['raw-format-dropped', 'raw-format-dropped'])
      expect(full.suppressedDiagnostics).toBe(0)
      const none = write(document, { maxLosses: 0 })
      expect(none.output).toBe(full.output)
      expect(none.diagnostics).toEqual([])
      expect(none.suppressedDiagnostics).toBe(2)
      const one = write(document, { maxLosses: 1 })
      expect(one.diagnostics).toEqual(full.diagnostics.slice(0, 1))
      expect(one.suppressedDiagnostics).toBe(1)
    })

    it(`${name}: strictLosses counts the suppressed losses too`, () => {
      const document = parse(source)
      const error = thrown(() => write(document, { strictLosses: true, maxLosses: 1 }))
      expect(error.diagnostics.map((entry) => entry.code)).toEqual(['raw-format-dropped'])
      expect(error.suppressedDiagnostics).toBe(1)
      expect(error.message).toContain('lost 2 constructs')
      const capped = thrown(() => write(document, { strictLosses: true, maxLosses: 0 }))
      expect(capped.diagnostics).toEqual([])
      expect(capped.suppressedDiagnostics).toBe(2)
    })
  }

  it('refuses a maxLosses that is not a count, and the 0.1 name', () => {
    const document = parse(source)
    for (const value of [-1, 1.5, '1', null]) expect(() => toMarkdown(document, { maxLosses: value as never })).toThrow(CarveOptionError)
    expect(() => toMarkdown(document, { maxRenderLosses: 0 } as never)).toThrow(CarveOptionError)
  })
})
