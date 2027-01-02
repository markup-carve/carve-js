// C2-N-018, C2-N-020: an include in a footnote outside a `@lines` or `@region` selection is expanded once.
import { describe, expect, it } from 'vitest'
import { tabs } from '../public/extensions.ts'
import { render, renderWithDiagnostics } from '../src/index.ts'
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

describe('the content of a definition outside the selection', () => {
  const html = (source: string, files: Record<string, string>) => run(source, files).html

  it('expands a snippet use, or reports it', () => {
    const files = { a: 'Read[^n]\n\n[^n]: See {{ $brand }}.' }
    expect(html('{{ a @lines:1-1 }}\n\n{$brand}: Luna', files)).toContain('<p>See Luna.<a')
    const { html: kept, diagnostics } = run('{{ a @lines:1-1 }}', files)
    expect(kept).toContain('<p>See {{ $brand }}.<a')
    expect(diagnostics.map(({ code, file }) => ({ code, file }))).toEqual([{ code: 'snippet-unresolved', file: 'a' }])
  })

  it('resolves the references of a note', () => {
    const files = {
      a: 'One.[^a]\n\n[^a]: Two.[^b]\n\n[^b]: March [log][x] </#Sec>.\n\n[x]: /ok\n',
      r: '%% #region r\nOne.[^a]\n%% #endregion r\n\n[^a]: [home][x]\n\n[x]: /ok\n',
    }
    const lines = html('{{ a @lines:1-1 }}\n\n= Sec\n', files)
    expect(lines).toContain('<p>Two.<a id="fnref2" href="#fn2" role="doc-noteref"><sup>2</sup></a>')
    expect(lines).toContain('<p>March <a href="/ok">log</a> <a href="#Sec">Sec</a>.')
    expect(html('{{ r @region:r }}', files)).toContain('<p><a href="/ok">home</a>')
  })

  it('C2-H-172: leaves out a bidirectional control', () => {
    expect(html('{{ a @lines:1-1 }}', { a: 'One.[^a]\n\n[^a]: x \u202Ey\n' })).toContain('<p>x y<a')
  })
})

it('expands an include next to an extension of many lines', () => {
  const source = `{{ a }}\n\n:::: tabs\n::: tab "Results"\n${'Status normal.\n'.repeat(65_000)}:::\n::::\n`
  const html = render(source, { ...tabs(), includes: { resolver: virtualResolver(FILES) } })
  expect(html.startsWith('<p>Note text.</p>')).toBe(true)
  expect(html.split('Status normal.')).toHaveLength(65_001)
})
