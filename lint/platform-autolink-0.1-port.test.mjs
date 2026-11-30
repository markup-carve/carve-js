import { expect, it } from 'vitest'
import { lint } from './lint.ts'

// Port of carve-php 0.1.18 tests/TestCase/Lint/PlatformAutolinkLintTest.php, testBattery and
// testReadingsThatMatchTheReferenceEngine (carve#7084, #7085, #7086). Its `tilde fence` row is left out: `~~~` opens no
// code block in 0.2, so the lines are a paragraph.
const M = 'platform-mention-token'
const I = 'platform-issue-reference'
const ROWS = [
  ['email prose', 'Write to user@example.com today.\n', []],
  ['types package', 'Install @types/node now.\n', [[M, 1, 9, '@types']]],
  ['param annotation', 'The @param annotation.\n', [[M, 1, 5, '@param']]],
  ['daily shortcut', 'The @daily shortcut.\n', [[M, 1, 5, '@daily']]],
  ['issue number', 'See #42 now.\n', [[I, 1, 5, '#42']]],
  ['issue in parens', 'See (#123) now.\n', [[I, 1, 6, '#123']]],
  ['selector', 'The #a1 selector.\n', []],
  ['release tag', 'The #release-1.0 tag.\n', []],
  ['markdown heading', '## 2 things\n', []],
  ['inline code is scanned', 'Use `@param` and `#42` here.\n', [[M, 1, 6, '@param'], [I, 1, 19, '#42']]],
  ['plain code fence', '```\n@param and #42\n```\n', []],
  ['raw code fence', '```=html\n@param and #42\n```\n', []],
  ['frontmatter', '---\nauthor: @mark\nissue: #42\n---\n\nBody.\n', []],
  ['link reference definition', '[a]: https://e.com/@mark/#42\n\nSee [a].\n', []],
  ['abbreviation definition', '*[HTML]: @mark and #42\n\nHTML here.\n', []],
  ['link destination', 'See [x](https://e.com/@mark/#42) now.\n', []],
  ['bare url', 'See https://e.com/#99 now.\n', []],
  ['link label', 'See [@param](https://e.com) now.\n', [[M, 1, 6, '@param']]],
  ['bare close-paren text', 'See ](#123) now.\n', [[I, 1, 7, '#123']]],
  ['line comment', '%% @param and #42\n\nBody.\n', []],
  ['both tokens', 'Both @param and #42 here.\n', [[M, 1, 6, '@param'], [I, 1, 17, '#42']]],
  ['double at', 'Email a@@b now.\n', []],
  ['path segment', 'Path a/#42 here.\n', []],
  ['double hash', 'Tag ##42 here.\n', []],
  ['dotted mention', 'The @a.b.c name.\n', [[M, 1, 5, '@a.b.c']]],
  ['mention before period', 'End with @mark.\n', [[M, 1, 10, '@mark']]],
  ['issue with suffix', 'See #42-x now.\n', []],
  ['underscore mention', 'The @_x tag.\n', [[M, 1, 5, '@_x']]],
  ['digit mention', 'The @1x tag.\n', [[M, 1, 5, '@1x']]],
  ['unreferenced footnote', 'Body.\n\n[^n]: About @param and #42\n', []],
  ['referenced footnote', 'Body[^n] text.\n\n[^n]: About @param and #42\n', [[M, 3, 13, '@param'], [I, 3, 24, '#42']]],
  ['caption before fence', '^ Caption with @param and #42\n\n```\ncode\n```\n', [[M, 1, 16, '@param'], [I, 1, 27, '#42']]],
  ['caption after fence', '```\ncode\n```\n\n^ Caption with @param and #42\n', [[M, 5, 16, '@param'], [I, 5, 27, '#42']]],
  ['quoted fence', '> ```\n> @param and #42\n> ```\n', []],
  ['list fence', '- ```\n  @param and #42\n  ```\n', []],
  ['heading content', '# About @param and #42\n', [[M, 1, 9, '@param'], [I, 1, 20, '#42']]],
  ['table cells', '| a | b |\n|---|---|\n| @param | #42 |\n', [[M, 3, 3, '@param'], [I, 3, 12, '#42']]],
  ['email autolink', 'Mail <mark@example.com> now.\n', []],
  ['url autolink', 'See <https://e.com/#99> now.\n', []],
  ['escaped mention', 'Use \\@param here.\n', [[M, 1, 6, '@param']]],
  ['escaped issue', 'Use \\#42 here.\n', [[I, 1, 6, '#42']]],
  ['unreferenced footnote continuation', 'Body.\n\n[^n]: First @param line\n    second #42 line\n', []],
  ['referenced footnote continuation', 'Body[^n].\n\n[^n]: First @param line\n    second #42 line\n', [[M, 3, 13, '@param'], [I, 4, 12, '#42']]],
  ['different referenced footnote', 'Body[^m].\n\n[^n]: About @param\n\n[^m]: ok\n', []],
  ['indented link reference definition', '  [a]: https://e.com/@mark\n\nSee [a].\n', []],
  ['comment fence', '%%%\n@param and #42\n%%%\n\nBody.\n', []],
  ['after frontmatter', '---\ntitle: x\n---\n\nSee @param now.\n', [[M, 5, 5, '@param']]],
  ['late thematic break', 'Body.\n\n---\nauthor: @mark\n---\n', [[M, 4, 9, '@mark']]],
  ['unclosed fence', '```\n@param and #42\n', []],
  ['fence with language', '``` php\n@param\n```\n', []],
  ['div is scanned', '::: note\n@param and #42\n:::\n', [[M, 2, 1, '@param'], [I, 2, 12, '#42']]],
  ['mention starts', '@param starts.\n', [[M, 1, 1, '@param']]],
  ['issue starts', '#42 starts.\n', [[I, 1, 1, '#42']]],
  ['bare URL query holds an at-word', 'See https://e.com/x?u=@mark now.\n', []],
  ['bare URL query holds a hash-number', 'See https://e.com/x?a=1&b=#42 now.\n', []],
  ['bare URL path holds an at-word after a colon', 'See https://e.com/x:@mark now.\n', []],
  ['link destination query holds an at-word', 'See [x](https://e.com/y?u=@mark) now.\n', []],
  ['relative destination holds an at-word', 'See [x](/y?u=@mark) now.\n', []],
  ['relative destination holds a hash-number', 'See [x](/y?a=1&b=#42) now.\n', []],
  ['a destination inside a code span is masked', 'Use `[x](#42)` here.\n', []],
  ['an abbreviation definition in a blockquote is read', '> *[HTML]: @mark\n', [[M, 1, 12, '@mark']]],
  ['an abbreviation definition at column 0 is not', '*[HTML]: @mark\n', []],]

function summarize(source) {
  const starts = [0]
  for (let at = source.indexOf('\n'); at >= 0; at = source.indexOf('\n', at + 1)) starts.push(at + 1)
  return lint(source, { platforms: ['github'] }).filter((entry) => entry.code.startsWith('platform-')).map((entry) => {
    const start = entry.range.startOffset
    const line = starts.findLastIndex((offset) => offset <= start)
    return [entry.code, line + 1, start - starts[line] + 1, source.slice(start, entry.range.endOffset)]
  })
}

it.each(ROWS)('C2-W-109: %s', (_name, source, expected) => {
  expect(summarize(source)).toEqual(expected)
})

it('C2-W-109: a token is read across the nodes the parse split it into', () => {
  expect(summarize('A b@@c, x/#1, ##2 and #3-x.\n')).toEqual([])
  expect(summarize('See *@a*.b and `#4`.\n')).toEqual([[M, 1, 6, '@a'], [I, 1, 17, '#4']])
  expect(summarize('Go https://e.com/@a?b=#5 then @c and #6.\n')).toEqual([[M, 1, 31, '@c'], [I, 1, 38, '#6']])
  expect(summarize('#7/ #8# #9_ @d.e. @f-\n')).toEqual([[M, 1, 13, '@d.e'], [M, 1, 19, '@f-']])
})

it('C2-W-109: each rule switches off by itself', () => {
  const codes = (rules) => lint('`@a` and `#1`\n', { platforms: ['github'], rules }).map((entry) => entry.code)
  expect(codes({ [M]: 'off' })).toEqual([I])
  expect(codes({ [I]: 'off' })).toEqual([M])
})
