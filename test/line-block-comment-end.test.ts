import { expect, it } from 'vitest'
import { parseWithDiagnostics } from '../src/index.ts'

it('excludes trailing blank lines from an unclosed comment inside a line block (carve#8403)', () => {
  for (const blanks of ['\n', ' \t\n\n', '\n  \n']) {
    const result = parseWithDiagnostics('::: |\n%%%\n' + blanks + ':::')
    expect(result.tree.children).toMatchObject([{ children: [
      { type: 'comment', value: '', pos: { startOffset: 6, endOffset: 9, endLine: 2, endColumn: 4 } },
    ] }])
    expect(result.diagnostics).toMatchObject([{ code: 'unclosed-comment-fence', range: { startOffset: 6, endOffset: 9 } }])
  }
})

it('preserves internal blanks and those before a comment closer', () => {
  const result = parseWithDiagnostics('::: |\n%%%\na\n\nb\n\n%%%\n:::')
  expect(result.tree.children).toMatchObject([{ children: [{ type: 'comment', value: 'a\n\nb\n' }] }])
  expect(result.diagnostics).toEqual([])
})
