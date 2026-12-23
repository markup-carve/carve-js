// C2-N-020: a finding inside a selected part of an included file counts in the coordinates of the file, and `positions`
// changes no message (carve-js#6732, carve-js#6731).
import { describe, expect, it } from 'vitest'
import { parseWithDiagnostics } from '../src/index.ts'
import { detailsExtension } from '../src/extensions/standard/details.ts'
import { mathBlock } from '../src/extensions/standard/math-block.ts'

const report = (text: string, options: string, positions: boolean) =>
  parseWithDiagnostics(`{{ a.crv ${options} }}\n`, { positions, extensions: [detailsExtension],
    includes: { resolver: () => ({ id: 'a.crv', text }) } }).diagnostics

describe.each([true, false])('findings of a selection with positions: %s', (positions) => {
  it.each([
    ['a named div', 'intro line\n:::note!\n:::\n', '@lines:2-3', 18, 19],
    ['a claimed div', 'intro line\n:::details!\n:::\n', '@lines:2-3', 21, 22],
    ['non-ASCII lines above', 'é\n\n:::note!\n:::\n', '@lines:3-4', 11, 12],
    ['a region', 'a\n%% #region r\n:::note!\n:::\n%% #endregion r\n', '@region:r', 22, 23],
  ])('places the further words of %s', (_name, text, options, startOffset, endOffset) => {
    expect(report(text, options, positions)).toMatchObject([
      { code: 'fence-title-syntax', path: '/children/0/children/0', file: 'a.crv', range: { startOffset, endOffset } },
    ])
  })

  it.each([
    ['intro\n> ```\n> y\n\nx\n', '@lines:2-5', 'it ends at the end of its container on line 3'],
    ['intro\n- a\n\n ```\n b\n+\nx\n', '@lines:2-7', 'a continuation marker on line 6 ends it'],
    ['intro\n- ::: |\n %%%\n+\nx\n  :::\n', '@lines:2-6', 'a continuation marker on line 4 ends it'],
    ['```\ny\n', '@lines:1-2', 'it runs to the end of the document'],
  ])('names the line of the file for %j', (text, options, ending) => {
    const [first] = report(text, options, positions)
    expect(first?.message).toContain(ending)
  })
  it('names the line of the file for a claimed fence', () => {
    const { diagnostics } = parseWithDiagnostics('{{ a.crv @lines:2-5 }}\n', { positions, extensions: [...mathBlock().extensions],
      includes: { resolver: () => ({ id: 'a.crv', text: 'intro\n> ```math\n> y\n\nx\n' }) } })
    expect(diagnostics[0]?.message).toContain('on line 3.')
  })
})
