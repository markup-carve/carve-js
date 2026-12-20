import { describe, expect, it, vi } from 'vitest'
import type { Inline } from '../src/ast.ts'
import type { ExtensionContent } from '../src/html-attributes.ts'
import { renderWithDiagnostics } from '../src/index.ts'
import { expectBuiltInputScansLinearly, perfIt } from './helpers/scaling.ts'

const unit = '[x][y] '
const references = (bytes: number): string => unit.repeat(Math.ceil((bytes - 1) / unit.length)) + '\n'

type Slot = Inline[] | ExtensionContent

function isLabel(result: IteratorResult<Slot, string>): boolean {
  if (result.done) return false
  const slot = result.value
  return Array.isArray(slot) && slot.length === 1 && slot[0]?.type === 'text' && slot[0].value === 'x'
}

describe('warm HTML rendering of repeated references (#6677)', () => {
  it.each([2048, 8192, 32768])('renders %i bytes without suspending a writer for each text label', (bytes) => {
    const source = references(bytes)
    // Count actual suspensions synchronously, independent of CPU speed and GC timing.
    const generators = Object.getPrototypeOf((function* () {}).prototype) as Generator<Slot, string, string>
    const next = vi.spyOn(generators, 'next')
    try {
      const result = renderWithDiagnostics(source)
      const suspended = next.mock.results.filter(call => call.type === 'return' && isLabel(call.value))
      expect(result.html).toBe(`<p>${source.trimEnd()}</p>`)
      expect(result.diagnostics).toEqual([])
      expect(suspended).toHaveLength(0)
    } finally {
      next.mockRestore()
    }
  })

  it('resumes nested and attributed labels beside resolved and unresolved text', () => {
    const source = '[x&][y] [x][y]{.a} [*x*][y] [a][] [b][k]\n\n[k]: /x'
    expect(renderWithDiagnostics(source).html).toBe('<p>[x&amp;][y] [x][y]{.a} [<strong>x</strong>][y] [a][] <a href="/x">b</a></p>')
  })

  it('keeps allowed ASCII whitespace and replaces invalid controls', () => {
    expect(renderWithDiagnostics('A\rB\tC\fD\u0001E').html).toBe('<p>A\rB\tC\fD\ufffdE</p>')
  })

  perfIt('scales linearly from 8 to 32 KiB', () => {
    expectBuiltInputScansLinearly(renderWithDiagnostics, references, { label: 'linkRefs', smallRepeats: 8192, minSampleMs: 20 })
  })
})
