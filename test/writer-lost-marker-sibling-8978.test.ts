import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

function fmt(input: string): [source: string, losses: string[]] {
  const { source, diagnostics } = formatWithDiagnostics(input)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

const lost = (...items: number[]): string[] =>
  items.map((item) => `structure-unspellable /children/0/children/${item}/children/0/children/0`)

// C2-W-016, C2-W-124: the line ending takes the CR behind the first marker, so the list reads back as one paragraph.
describe('an item below a first marker that loses its only CR', () => {
  it.each<[string, string, string, string[]]>([
    ['a closing brace (carve#8978)', '- \r\r\n- }', '- \r\n- }\n', lost(0)],
    ['an opening brace', '- \r\r\n- {\n', '- \r\n- {\n', lost(0)],
    ['an ordered marker', '1. \r\r\n2. }\n', '1. \r\n2. }\n', lost(0)],
    ['a quote that needs a backslash', '- \r\r\n- > \\- x\n- }\n', '- \r\n- > \\- x\n- }\n', lost(0)],
    ['more items and another lost marker', '- \r\r\n- *a*\n- }\n- \r\r\n', '- \r\n- *a*\n- }\n- \r\n', lost(0, 3)],
  ])('keeps its text bare and without a report: %s', (_, input, source, losses) => {
    expect(fmt(input)).toEqual([source, losses])
  })

  it.each<[string, string, string]>([
    ['a list marker', '- \r\r\n- \\- x\n', '- \r\n- \\- x\n'],
    ['a heading marker', '- \r\r\n- \\# h\n', '- \r\n- \\# h\n'],
    ['a dash run', '- \r\r\n- \\---\n', '- \r\n- \\---\n'],
    ['a quote mark beside an unpaired bracket', '- \r\r\n- \\[^a\n- b\\"\n[x]: /u\n', '- \r\n- \\[^a\n- b\\"\n  [x]: /u\n'],
  ])('keeps the backslash that the item needs on its own: %s', (_, input, source) => {
    expect(fmt(input)).toEqual([source, lost(0)])
  })

  // Values are those of carve-php: a CR that is lost elsewhere has the lines of the list compared as usual.
  it.each<[string, string, string, string[]]>([
    ['a paragraph above', 'q\r\r\n\n- \r\r\n- \\{#i}\n', 'q\r\n\n- \r\n- \\{#i\\}\n',
      ['field-unspellable /children/0/children/0/value', 'structure-unspellable /children/1/children/0/children/0/children/0']],
    ['a code block below', '- \r\r\n- \\{#i}\n\n```\na\r\r\n```\n', '- \r\n- \\{#i\\}\n\n```\na\r\n```\n',
      [...lost(0), 'field-unspellable /children/1/value']],
    ['an image description below', '- \r\r\n- \\{#i}\n\n![a\r\r\nb](u)\n', '- \r\n- \\{#i\\}\n\n![a\r\nb](u)\n',
      [...lost(0), 'field-unspellable /children/1/children/0/alt']],
  ])('escapes as usual where the document loses another CR in %s', (_, input, source, losses) => {
    expect(fmt(input)).toEqual([source, losses])
  })

  it('escapes as usual where a bracket of another group waits for the read-back', () => {
    expect(fmt('- \r\r\n- }\n\n[b]{\n')).toEqual(['- \r\n- \\}\n\n[b]{\n', lost(0, 1)])
  })

  it('keeps a link below an item whose bracket could take its closer', () => {
    expect(fmt('- \r\r\n- *[*\n- [l](u)\n- `c`](u)\n')[0]).toBe('- \r\n- *\\[*\n- [l](u)\n- `c`\\](u)\n')
  })

  it('keeps a code span below an item whose backtick could take its opener', () => {
    expect(fmt('- \r\r\n- \\`a\\`\n- `c`\n')[0]).toBe('- \r\n- \\`a\\`\n- `c`\n')
  })

  it.each<[string, string, string]>([
    ['a text', '- \r\r\n- `a\n- b`\n', '- \r\n- \\`a\n- b`\n'],
    ['a literal span', '- \r\r\n- `a\n- !`b`\n', '- \r\n- \\`a\n- !`b`\n'],
    ['a link destination', '- \r\r\n- `a\n- [x](u`v)\n', '- \r\n- \\`a\n- [x](u`v)\n'],
    ['an attribute', '- \r\r\n- `a\n- [x]{t=`}\n', '- \r\n- \\`a\n- [x]{t=`}\n'],
  ])('escapes a backtick that could pair with one of another item in %s', (_, input, source) => {
    expect(fmt(input)[0]).toBe(source)
  })

  it.each<[string, string, string, string[]]>([
    ['another CR', '- \r\r\n- }\n\n> x\n^ ![a\r\r\n  b](u)\n', '- \r\n- \\}\n\n> x\n^ ![a\r\n  b](u)\n',
      [...lost(0, 1), 'field-unspellable /children/1/caption/children/0/children/0/alt']],
    ['a bracket that waits for the read-back', '- \r\r\n- }\n\n> x\n^ [b]{\n', '- \r\n- \\}\n\n> x\n^ [b]{\n', lost(0, 1)],
  ])('escapes as usual where a caption holds %s', (_, input, source, losses) => {
    expect(fmt(input)).toEqual([source, losses])
  })

  it.each<[string, string, string]>([
    ['a comment', '- \r\r\n- } x`\n- *z*\n- %% c`\n',
      '- \r\n- } x\\`\n- *z*\n- %% c`\n'],
    ['a code fence', '- \r\r\n- } x```\n- *z*\n- ``` js\n  code\n  ```\n',
      '- \r\n- } x\\`\\`\\`\n- *z*\n- ```js\n  code\n  ```\n'],
    ['an attribute line', '- \r\r\n- } x`\n- *z*\n- {t=`}\n  > q\n',
      '- \r\n- } x\\`\n- *z*\n- {t=`}\n  > q\n'],
    ['a title', '- \r\r\n- } x`\n- *z*\n- ::: x "t`"\n  d\n  :::\n',
      '- \r\n- } x\\`\n- *z*\n- ::: x "t`"\n  d\n  :::\n'],
    ['a code span in a title', '- \r\r\n- } x`\n- *z*\n- ::: x "`c` d"\n  d\n  :::\n',
      '- \r\n- } x\\`\n- *z*\n- ::: x "`c` d"\n  d\n  :::\n'],
    ['a comment block', '- \r\r\n- } x`\n- *z*\n- %%%\n  b`\n  %%%\n',
      '- \r\n- } x\\`\n- *z*\n- %%%\n  b`\n  %%%\n'],
  ])('keeps the item between a text backtick and one of %s', (_, input, source) => {
    expect(fmt(input)[0]).toBe(source)
  })
})
