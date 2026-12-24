// carve-js#6822: with `sourceLines`, the div around the fallback of an extension node carries its line (C2-H-016, C2-X-035).
import { describe, expect, it } from 'vitest'
import { codeCallouts, details, type ExtensionBundle, tocPlacement } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/index.ts'

function fallback(input: string, bundle: ExtensionBundle, sourceLines = true): string {
  const { html, diagnostics } = renderWithDiagnostics(input, { extensions: bundle.extensions, sourceLines })
  expect(diagnostics.map(({ code }) => code), input).toEqual(['extension-fallback-rendered'])
  return html
}

describe('the source line on the div around an extension fallback', () => {
  it('stands last on the div of a claimed block', () => {
    expect(fallback('{.c}\n::: details\nd\n:::\n', details())).toBe(
      '<div class="c" data-source-line="1">\n  <p data-source-line="3">d</p>\n</div>')
    expect(fallback('{.c}\n::: details\nd\n:::\n', details(), false)).toBe('<div class="c">\n  <p>d</p>\n</div>')
  })

  it('stands on the div around a code callout and a placed table of contents', () => {
    expect(fallback('{.c}\n``` js\na <1>\n```\n1. x\n', codeCallouts()).split('\n')[0]).toBe('<div class="c" data-source-line="1">')
    expect(fallback('::: toc\n:::\n\n= A\n', tocPlacement()).split('\n')[0]).toBe('<div class="toc" data-source-line="1">')
  })

  it('replaces an authored key of that name and adds no div of its own', () => {
    expect(fallback('{data-source-line=9 .c}\n::: details\nd\n:::\n', details()).split('\n')[0]).toBe('<div class="c" data-source-line="1">')
    expect(fallback('::: details\nd\n:::\n', details())).toBe('<p data-source-line="2">d</p>')
  })
})
