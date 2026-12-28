// C2-N-018, C2-N-020: an include in a footnote outside a `@lines` or `@region` selection is expanded once.
import { describe, expect, it } from 'vitest'
import { renderWithDiagnostics } from '../src/index.ts'
import { type IncludeRequest } from '../src/include-settings.ts'
import { virtualResolver } from './support/includes.ts'

const NOTE = 'L[^n]\n\n[^n]: {{ a }}\n'
const FILES = {
  a: 'Note text.\n', lines: NOTE, region: `%% #region x\nL[^n]\n%% #endregion x\n\n[^n]: {{ a }}\n`,
  outer: '{{ lines @lines:1-1 }}\n\nAside.\n',
}

function run(source: string, files: Record<string, string>, count?: number) {
  const calls: IncludeRequest[] = []
  const includes = { resolver: virtualResolver(files, calls), ...(count === undefined ? {} : { count }) }
  const { html, diagnostics } = renderWithDiagnostics(source, { includes })
  return { html, calls: calls.map((call) => call.path), diagnostics }
}

describe('an include in a footnote outside the selection', () => {
  it.each([
    ['{{ lines @lines:1-1 }}', ['lines', 'a']],
    ['{{ region @region:x }}', ['region', 'a']],
    ['{{ outer @lines:1-1 }}', ['outer', 'lines', 'a']],
  ])('is expanded: %s', (source, calls) => {
    const output = run(source, FILES)
    expect(output.html).toContain('<p>Note text.')
    expect(output.calls).toEqual(calls)
    expect(output.diagnostics).toEqual([])
  })

  it('reports a missing file at its place in the included file', () => {
    const { a: _, ...files } = FILES
    const output = run('{{ lines @lines:1-1 }}', files)
    expect(output.diagnostics.map(({ code, file, range }) => ({ code, file, range }))).toEqual(
      ['include-not-found', 'include-unresolved'].map((code) => ({ code, file: 'lines', range: { startOffset: 13, endOffset: 20 } })))
  })

  it('counts once toward the cap', () => {
    expect(run('{{ lines @lines:1-1 }}', FILES, 2).diagnostics).toEqual([])
    expect(run('{{ lines @lines:3-3 }}\n\nM[^n]', FILES, 2).diagnostics).toEqual([])
    expect(run('{{ lines @lines:1-1 }}', FILES, 1).diagnostics.map((entry) => entry.code)).toEqual(['include-budget', 'include-unresolved'])
  })
})
