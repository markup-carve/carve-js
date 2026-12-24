import { describe, expect, it } from 'vitest'
import { format, formatWithDiagnostics, lint, parse, writeWithDiagnostics } from '../src/index.ts'
import { checkWriter } from './support/writer-checks.ts'

function expectFormat(input: string, expected: string): void {
  const result = formatWithDiagnostics(input)
  expect(result.source).toBe(expected)
  expect(result.diagnostics).toEqual([])
  expect(formatWithDiagnostics(expected).source).toBe(expected)
}

describe('C2-W-075, C2-B-081: verbatim references behind a definition shape in a container (#6693)', () => {
  it.each([
    '> [^x]: [][ a]\n',
    '- [^x]: [][ a]\n',
    '> [^x]: [b][a ]\n',
    '> [^x]: ![b][ a]\n',
    '> [k]: b\n> [][ a]\n',
    '> *[x]: [][ a]\n',
    '> - [^x]: [b][ a]\n>\n>   [^y]: [c][ d]\n',
  ])('keeps the label of %j', (source) => expectFormat(source, source))
})

describe('C2-W-125, case six: text that joins the run of a sign (#6695)', () => {
  it.each([
    ['<=\\===\\]', '<=\\===]\n'],
    ['>=\\===\\.', '>=\\===.\n'],
    ['!=\\=\\?', '!=\\=?\n'],
    ['<=\\>\\]', '<=\\>]\n'],
    ['+-\\+\\]', '+-\\+]\n'],
    ['<=\\=== {*a*}', '<=\\=== *a*\n'],
    ['<=\\=== ``a``', '<=\\=== `a`\n'],
    ['x { >=\\=', 'x { >=\\=\n'],
    ['x \\{a=+-\\-}', 'x \\{a=+-\\-}\n'],
    ['x \\{a=+-\\-...}', 'x \\{a=+-\\-...}\n'],
    ['x { ----\\>', 'x { ----\\>\n'],
    ['x \\{a=+-\\-@b}', 'x \\{a=+-\\-@b}\n'],
    ["x \\{a=+-\\- b='}'}", "x \\{a=+-\\- b='}'}\n"],
    ['x \\{a=+-\\-{}', 'x \\{a=+-\\-{}\n'],
    ['x \\{a=+-\\-} *b*', 'x \\{a=+-\\-} *b*\n'],
    ['x \\{a={+-\\-}', 'x {a=\\{+-\\-}\n'],
    ['x \\{a=``b``---\\->}', 'x \\{a=`b`---\\->}\n'],
    // The reader reports the dash behind the plus, so every dash of the text takes its escapes (C2-W-088).
    ['+-\\- a \\-- b', '+-\\- a \\-\\- b\n'],
    ['x { +-\\---\\>', 'x { +-\\---\\>\n'],
    ['x {a=+-\\+}', 'x {a=+-\\+}\n'],
    ['x {a=----\\>}', 'x {a=----\\>}\n'],
    ['x {a=----\\>@b}', 'x {a=----\\>@b}\n'],
    ['x < !=\\<==', 'x \\< !=\\<==\n'],
    ['x < !=\\<-->', 'x \\< !=\\<-->\n'],
    ['^[!=\\===>', '^[!=\\===>\n'],
    ['x <=\\===<=\\===', 'x <=\\===<====\n'],
    // The same characters behind other signs.
    ['x \\{a=--\\>!}\n\nx \\{a=...-->!}', 'x \\{a=--\\>!}\n\nx \\{a=...-->!}\n'],
    // The second dash of the run finds the backslash in place.
    ['^[a ----\\> {*b*}', '^[a ----\\> *b*\n'],
    // Two equals signs read as an arrow, a node of the same type, and took the escape before.
    ['<=\\==\\]', '<=\\==]\n'],
  ])('writes %j without the other escapes', (source, expected) => expectFormat(source, expected))
})

describe('C2-W-146: leading pipes in text written as authored (carve#8490)', () => {
  it.each([
    '| a\n\\---->\n',
    '= x\n  | \\---->\n',
    '::: |\n| \\---->\n:::\n',
    '| a |\n^ x\n  | \\---->\n',
  ])('keeps the bytes of the restored block %j, which lint reports', (source) => {
    expectFormat(source, source)
    expect(lint(source).map((entry) => entry.code)).toContain('table-shaped-paragraph')
  })

  it.each(['\\| \\---->\n', '::: |\n\\| \\---->\n:::\n'])('keeps the authored backslash of %j, which lints clean', (source) => {
    expectFormat(source, source)
    expect(lint(source)).toEqual([])
  })

  it.each([['| a\n', '\\| a\n'], ['::: |\n| a\n:::\n', '::: |\n\\| a\n:::\n']])('escapes the pipe of %j, which the writer spells',
    (source, expected) => expectFormat(source, expected))

  // carve#8606: the bare line is a table row, the candidate with its backslash reads back, so no block is restored.
  it.each([
    ['> `\n> >`*[\n|*[^\n{]|', '> `\n> >`*[\n> \\|*[^{]|\n'],
    ['`\n>`*[\n|*[^\n{]|', '`\n>`*[\n\\|*[^{]|\n'],
    ['$`\nx`*[\n|*[^\n{]|', '$`\nx`*[\n\\|*[^{]|\n'],
  ])('escapes the leading pipe of %j below a span over two lines', (source, expected) => {
    expectFormat(source, expected)
    expectFormat(expected, expected)
    expect(lint(expected).map((entry) => entry.code)).toEqual(['unresolved-footnote'])
  })

  it('keeps the text of a full reference above the escaped pipe', () => {
    const expected = '[x\n| abc][ k]\n`\n>`*[\n\\|*[^{]|\n\n[k]: /u\n'
    expectFormat('[x\n| abc][ k]\n`\n>`*[\n|*[^\n{]|\n\n[k]: /u\n', expected)
    expectFormat(expected, expected)
  })

  it('leaves the pipe of a paragraph beside a table that only takes its rows back', () => {
    const source = '- | %% a |\n  + b |\n- {#z} text\n  | abc\n'
    const normalized = format(source, { normalize: true })
    expect(normalized).toContain('\n  | abc\n')
    expect(format(normalized)).toBe(normalized)
  })

  it('keeps the loss of a block beside a pipe that the lint round escaped', () => {
    const lost = '![x\r\r\ny](u)'
    for (const [source, path] of [
      [`| a\n\n${lost}`, '/children/1/children/0/alt'],
      [`| a\n@a\\_\n\n${lost}`, '/children/1/children/0/alt'],
      [`- | a\n- ${lost.replace('\ny', '\n  y')}`, '/children/0/children/1/children/0/children/0/alt'],
    ] as const) {
      expect(writeWithDiagnostics(parse(source)).diagnostics).toMatchObject([{ code: 'field-unspellable', path }])
    }
    // C2-W-090: an arrow behind a text hyphen has a spelling without its source, so it is no loss (carve#8537).
    expect(checkWriter('| a\n\n\\---->')).toBeNull()
    expect(checkWriter('| a\n@a\\_\n\n\\---->')).toBeNull()
    expect(checkWriter('- | a\n- \\---->')).toBeNull()
    expect(checkWriter('-{.c} | a\n  ^ \\---->')).toBeNull()
  })

  it('leaves the pipe of a sibling that the escape procedure wrote', () => {
    expectFormat('- ^ \\---->\n- {#z} text\\]\n  | abc', '- ^ \\---->\n- {#z} text]\n  | abc\n')
  })

  it('keeps the escape of an arrow on a caret line, and the caret', () => expectFormat('^ \\---->\n', '^ \\---->\n'))

  it.each([
    ['^ \\---->\n| a', '^ \\---->\n| a\n'],
    ['- ^ \\---->\n| a', '- ^ \\---->\n  | a\n'],
    ['^ \\---->\n\\| b\n| a', '^ \\---->\n\\| b\n| a\n'],
    ['^ \\---->\n| a \\|', '^ \\---->\n| a \\|\n'],
    ['- [x] | a\n  ^ \\---->', '- [x] | a\n  ^ \\---->\n'],
    ['- [?] | a\n  ^ \\---->', '- [?] | a\n  ^ \\---->\n'],
    ['. | a\n  ^ \\---->', '. | a\n  ^ \\---->\n'],
    ['- [ ] | a\n  ^ \\---->', '- [ ] | a\n  ^ \\---->\n'],
  ])('passes the independent check for %j', (source, expected) => {
    expectFormat(source, expected)
    expect(checkWriter(source)).toBeNull()
  })
})
