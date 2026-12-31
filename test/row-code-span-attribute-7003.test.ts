import { expect, it } from 'vitest'
import { rowClosingPipe } from '../src/lines.ts'
import { type DocumentNode, parse, render, treesEqual, writeWithDiagnostics } from '../public/index.ts'

it('carve-js#7003, C2-B-169: a code span that closes in the quoted value behind a pipe holds that pipe', () => {
  expect(render('| `a|b|{title="c`|d"}\n')).toBe('<p>| <code>a|b|{title="c</code>|d”}</p>')
})

it.each([
  ['a longer run', '| ``a|b|{title="c``|d"}'],
  ['an attribute behind a space', '| `a|b| {title="c`|d"}'],
  ['a span that opens in the last cell', '| a|b `c|{title="d`|e"}'],
  ['a second attribute block', '| `a|b|{.k}{title="c`|d"}'],
  ['a line comment', '| `a|b|{title="c`|d"} %% n'],
])('carve-js#7003: is text with %s', (_name, line) => {
  expect(render(`${line}\n`)).toMatch(/^<p>/)
  expect(render(`> ${line}\n`)).not.toContain('<table>')
  const below = render(`| x | y |\n${line}\n| z | w |\n`)
  expect(below.match(/<table>/g)).toHaveLength(2)
  expect(below).toContain('<p>| ')
})

// carve-rs 0.2.4 gives the same HTML for these lines.
it.each([
  ['a value in single quotes', "| `a|b|{title='c`|d'}", "<p>| <code>a|b|{title='c</code>|d’}</p>"],
  ['a header cell', '|= `a|b|{title="c`|d"}', '<p>|= <code>a|b|{title="c</code>|d”}</p>'],
  ['an attribute block in front of the span', '|{k="v"} `a|b|{title="c`|d"}', '<p>|{k="v"} <code>a|b|{title="c</code>|d”}</p>'],
  ['another part in front of the title', '| `a|b|{t=x title="c`|d"}', '<p>| <code>a|b|{t=x title="c</code>|d”}</p>'],
  ['a second backtick in the value', '| `a|b|{title="c`|`d"}', '<p>| <code>a|b|{title="c</code>|`d”}</p>'],
  ['two runs of other lengths', '| ``a|b`|{title="c``|`d"}', '<p>| <code>a|b`|{title="c</code>|`d”}</p>'],
])('C2-B-166, C2-B-169: reads the line from left to right with %s', (_name, line, html) => {
  expect(render(`${line}\n`)).toBe(html)
})

it('C2-B-169: a pipe behind the quoted value closes the row, and the code span takes the pipes before it', () => {
  expect(render('| `a|{title="c`|d"}|\n').replaceAll(/\n\s*/g, ''))
    .toBe('<table><tbody><tr><td><code>a|{title="c</code></td><td>d”}</td></tr></tbody></table>')
})

it.each([
  ['no backtick in the value', '| `a|b|{title="c|d"}', '<tr title="c|d"><td>`a</td><td>b</td></tr>'],
  ['a run of another length in the value', '| `a|b|{title="c``|d"}', '<tr title="c``|d"><td>`a</td><td>b</td></tr>'],
  ['a span closed in its cell', '| `a`|b|{title="c`|d"}', '<tr title="c`|d"><td><code>a</code></td><td>b</td></tr>'],
  ['an escaped backtick', '| \\`a|b|{title="c`|d"}', '<tr title="c`|d"><td>`a</td><td>b</td></tr>'],
  ['a pipe between backticks in the value', '| a|b|{title="`c|d`"}', '<tr title="`c|d`"><td>a</td><td>b</td></tr>'],
  ['an escaped backslash before such a pipe', '| a|b|{title="`x\\\\|y`"}', '<tr title="`x\\|y`"><td>a</td><td>b</td></tr>'],
])('C2-B-166: stays a row with %s', (_name, line, row) => {
  expect(render(`${line}\n`)).toContain(row)
})

/** `source`, whose row holds `{title=z}`, with `title` as that value. */
function titled(source: string, title: string): DocumentNode {
  const tree = JSON.stringify(parse(source)).replace('["title","z"]', () => JSON.stringify(['title', title]))
  return JSON.parse(tree) as DocumentNode
}

const CELLS = [
  ' \\`a', ' \\`\\`a', ' a\\`', ' `c` \\`x', ' [t](u "\\`")', ' ![t](u "\\`")', ' /i \\`/', ' [t](u "\\`") `x|y`',
  '{k="a\\`"} x', ' [x]{k="\\`"}', ' [x]{k="a \\`"} `x|y`',
]

it.each(['c`|d', '`c|d`', 'c`d', '``|'])(
  'C2-B-169, C2-W-088: a cell is written so that its backticks do not pair with the row attribute value %s', (title) => {
    for (const cell of CELLS) {
      const tree = titled(`|${cell} | b |{title=z}\n`, title)
      const { source, diagnostics } = writeWithDiagnostics(tree)
      expect(diagnostics, cell).toEqual([])
      expect(treesEqual(parse(source), tree), source).toBe(true)
    }
  })

it('carve-js#7003: the search behind a closing pipe stops at the end of its line', () => {
  const row = '| a |\n'
  // The escaped pipe of the next line belongs to that line.
  expect(rowClosingPipe(`${row}| b \\| c |\n`, 0, row.length - 1)).toBe(4)
})

it('C2-W-006: a sourced extension keeps its source where its attribute block escapes a backtick for the row', () => {
  const extension = { type: 'inline_extension', name: 'a.b', version: '1', children: [], fallback: [{ type: 'text', value: 'f' }],
    source: { form: 'inline', name: 'wiki', body: 'x' }, attrs: { keyValues: [['k', '`']] } }
  const tree = JSON.parse(JSON.stringify(parse('a z b\n\n| q | b |{t="c`|d"}\n'), (key, value: unknown) => {
    if (key === 'pos') return undefined
    // The loss of this paragraph makes the writer look for each source in its output.
    if (value === 'a z b') return 'a\n\nb'
    return typeof value === 'object' && value !== null && 'value' in value && value.value === 'q' ? extension : value
  })) as DocumentNode
  tree.extensions = [{ name: 'a.b', version: '1', required: false, slots: [] }]
  expect(writeWithDiagnostics(tree).source).toContain('| :wiki[x]{k="\\`"} | b |{t="c`|d"}')
})

it.each([
  ['a link destination', '| [a](x``y) |{t="\\`\\`|"}'],
  ['an image destination', '| ![a](x``y) | b |{t="\\`\\`|"}'],
  ['a destination and a title', '| [a](x``y "\\`") |{t="\\`\\`|"}'],
  ['a destination in a later cell', '| b | [a](x``y) |{.k #i t="c\\`\\`d|"}'],
  ['a destination and a class', '| [a](x``y) | b |{class="\\`\\`|"}'],
])('C2-B-169, C2-W-088: the row attribute escapes a backtick that would pair with one in %s', (_name, line) => {
  expectWritten(line)
})

it.each([
  ['the title alone', '| [a](u``){t=``} | [b](u`` "\\`") | `c` |'],
  ['the title alone beside an image', '| ![a](u``){t=``} | [b](u`` "\\`") | `c` |'],
  ['the attribute block alone', '| [a](u`` "``") | [b](u``){t="\\`"} | `c` |'],
])('C2-B-169, C2-W-088: a row escapes %s where another escape would split a run that closes in its cell', (_name, line) => {
  expectWritten(line)
})

it.each([
  ['a title and an attribute block of one cell', '| [a](x` "\\`\\`") |{k="\\`"} ![a](x``y) |{title="\\`\\`|"}'],
  ['one of two attribute blocks', '|{k=`} [a](x`){t="\\`"} |= [a](x``y) |{title="\\`\\`"}'],
  ['the row attribute and one of three cells', '| [a](x``y) | [a](x` "`") | [a](x "\\`\\`") |{title="`c|d\\`\\`"}'],
  ['a block whose bare neighbor closes a destination', '|{k="\\`"} [a](x``){t=``} |{k=`} a ` |{title=``}'],
  ['a block in front of a code span with a pipe', '|{k="\\`"} `c|d` [a](x`` "``") |{t="``"}'],
  ['such a block in a row of two cells', '|{k="\\`"} `c|d` | [a](x`` "``") |{t="``"}'],
])('C2-B-169, C2-W-088: each backtick run is escaped on its own in %s', (_name, line) => {
  expectWritten(line)
})

it('C2-W-117: a row that no escape keeps is reported where the backticks of its text hide the loss', () => {
  const values = ['a`|', '`c|d`']
  const tree = JSON.parse(JSON.stringify(parse('|{k="\\`"} \\` [a](x`y) |{title=z}\n| \\` |{title=z}\n'))
    .replaceAll('["title","z"]', () => JSON.stringify(['title', values.shift()]))) as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(treesEqual(parse(source), tree)).toBe(false)
  expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([['structure-unspellable', '/children/0']])
})

it.each([
  ['that the first write reports in its cells', '|{k="`"}```[](`)`|` \\`\\`|`[](`` "``")|'],
  ['that the first write reports at its columns', '|\\`|{k="\\`\\"``"}```[](`)`|`\\``||{k="`"}'],
])('C2-W-117: a row that gets another cell from the backticks of its text is reported, %s', (_name, line) => {
  const tree = parse(`${line}\n`)
  expect(tree.children[0]?.type).toBe('table')
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(treesEqual(parse(source), tree)).toBe(false)
  expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([['structure-unspellable', '/children/0']])
  expect(diagnostics[0]?.range).toEqual({ startOffset: 0, endOffset: line.length })
})

it.each(['x y', '`` ', '`` a'])('C2-W-117: the class "%s" is reported in a row that is written again', (name) => {
  const line = '|\\`\\`|[]{class=z}|{z}``c`|'
  const tree = JSON.parse(JSON.stringify(parse(`${line}\n`)).replace('["z"]', () => JSON.stringify([name]))) as DocumentNode
  const { diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ['field-unspellable', '/children/0/children/0/children/0/children/1/children/0/children/0/attrs'],
  ])
})

it.each([
  ['a longer row value', '| [a](x "\\`|"){k=`} |{k="p\\|q"} ![a](x`y) |{title=z}', 'c`|d'],
  ['a backtick in each cell', '|{k="a\\`"} < | [a](x "\\`|"){k=`} | [a](x`y) |{title=z}', 'c`d'],
  ['a run of two backticks that closes one in the destination', '| \\` [a](x``) `` | ` ``|` |{title=z}', 'c`|d'],
  ['a run of three backticks that closes one in the destination', '| \\` [a](x```) ``` | ` ```|` |{title=z}', 'c`|d'],
  ['a run that pairs with nothing beside it', '|= \\` [a](x``) `` |={k="\\`"} ``` |{k="p\\|q"} [a](x``){t=``} |{title=z}', '``|'],
])('C2-B-169, C2-W-088: a text keeps the backtick that closes in a destination of its cell, with %s', (_name, line, value) => {
  const tree = JSON.parse(JSON.stringify(parse(`${line}\n`))
    .replace('["title","z"]', () => JSON.stringify(['title', value]))) as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source), tree), source).toBe(true)
})

it.each([
  ['the row attribute alone where the text closes in its cell', '| [a](u``) `` | [a](u``) |{t="\\`\\`|"}'],
  ['the first of two backticks where the other closes in a destination', '|{k="\\``"} [a](u`) |{t="`|"}'],
  ['the first of three backticks', '|{k="\\```"} [a](u``) |{t="``|"}'],
  ['the first of two backticks in a title', '| [a](x "\\``") [a](u`) | b |{t="`|"}'],
  ['two of the three runs of one value', '|\\`[]{k="\\`\\"``"}```[](`)`|` \\`\\`x`x``|{k="`"}'],
])('C2-B-169, C2-W-088: a row escapes only %s', (_name, line) => {
  expectWritten(line)
})

it.each([
  ['beside a destination', '| {k="`"}[](`) | {k="`"} \\`\\` \\`\\` |{t="``|"}'],
  ['in a row that has no other spelling', '| {k="``"} {k="\\`"} \\` | {k="`"} `c` [](`) |{t="\\`|"}'],
  ['in two cells', '| `` a [](``) | {k="``"}`` {k="``"} | \\`\\` {k="`"}[](`) |{t="\\`|"}'],
])('C2-W-088: a backtick takes no backslash in an attribute block that is text, %s', (_name, line) => {
  expectWritten(line)
})

it('C2-W-011: a row that reads back keeps no report of the write before its escapes', () => {
  const line = '| {k="\\`"} \\` \\` |{t="\\`\\`|"}\n| {k="`"}\\` {k="``"} | \\`\\`{k="`"}[](`) |{t="`|"}'
  expectWritten(line)
})

it('C2-B-169: the text of a cell takes the escape before the row attribute does', () => {
  expect(writeWithDiagnostics(parse('| \\`\\`a | b |{title=c``d}\n')).source).toBe('| \\`\\`a | b |{title=c``d}\n')
})

/** The tree of the one-row table `line` reads back without a loss. */
function expectWritten(line: string): void {
  const tree = parse(`${line}\n`)
  expect(tree.children[0]?.type).toBe('table')
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source), tree), source).toBe(true)
}
