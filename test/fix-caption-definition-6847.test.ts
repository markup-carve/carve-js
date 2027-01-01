// C2-T-049: a fix rewrites only the range of its finding, also in a caption, and keeps what a reference resolves to.
import { expect, it } from 'vitest'
import { fix, fixEdits, lint } from '../public/index.ts'

it.each([
  ['```\nx\n```\n^ a **b** c\n', '```\nx\n```\n^ a *b* c\n'],
  ['| a |\n^ a **b** c\n', '| a |\n^ a *b* c\n'],
  ['> a\n^ a **b** c\n', '> a\n^ a *b* c\n'],
])('fixes a finding in the caption of %j', (source, fixed) => {
  expect(fix(source).output).toBe(fixed)
})

it('keeps a byte order mark', () => {
  expect(fix('\uFEFF**b**\n').output).toBe('\uFEFF*b*\n')
  expect(fix('\uFEFF\uFEFF**b**\n').output).toBe('\uFEFF\uFEFF*b*\n')
})

it('offers no edits that change the id a link definition names', () => {
  const edits = (source: string) => {
    const finding = lint(source).find(({ code }) => code === 'markdown-strikethrough-double-tilde')
    return finding && fixEdits(source, finding)
  }
  expect(edits('# a~~N~~b\n\n[t][x]\n\n[x]: #a-N-b\n')).toBeNull()
  expect(edits('# a~~N~~b\n\n[t][x]\n\n[x]: /u\n')).toHaveLength(2)
})
