import { expect, it } from 'vitest'
import { format, formatWithDiagnostics, parse, parseWithLayout, treesEqual, writeWithDiagnostics } from '../public/index.ts'
import { prepareDocumentWriter, writeTreeWithStats, type WriterStats } from '../src/write.ts'
import { writeGroup } from '../src/write-plan-group.ts'
import { WORK_FLOOR } from '../src/write-repair-state.ts'
import { createWriter } from '../src/write-state.ts'
import { ofType } from './support/nodes.ts'
import { writtenAs } from './support/written-as.ts'

function expectPlannedLoss(source: string): void {
  const { tree, layout } = parseWithLayout(source)
  const { output, stats } = writeTreeWithStats(tree, { layout }, 'plan', false)
  expect(stats).toMatchObject({ planned: 1, repaired: 0, parses: 0 })
  expect(output.diagnostics.map(({ code }) => code)).toEqual(['field-unspellable'])
}

it.each(['> ', '- ', '> - ', '- > > '])('plans a lone CR below %j without parsing again', prefix => {
  expectPlannedLoss(prefix + 'x\r \n')
})

it.each(['x\r \r\n', 'x\r\t \r\n', '> x\r \r\n'])('recognizes the CRLF terminator in %j', source => {
  expectPlannedLoss(source)
})

it('verifies the whole group when the last inline has no position', () => {
  const source = '::a[\\---->]\n'
  const { tree, layout } = parseWithLayout(source)
  const label = ofType(tree.children[0], 'leaf_extension')
  delete ofType(label.children[1], 'smart_punctuation').pos
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe(source)
  expect(result.diagnostics).toEqual([])
})

it('preserves U+FEFF at the start of an authored title alongside a body edit', () => {
  const source = '::: warning "\uFEFF\\---->"\nold\n:::\n'
  const { tree, layout } = parseWithLayout(source)
  const host = ofType(tree.children[0], 'admonition')
  ofType(ofType(host.children[0], 'paragraph').children[0], 'text').value = 'new'
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe(source.replace('old', 'new'))
  expect(result.diagnostics).toEqual([])
})

it('trims a restored line comment before a bare hard break', () => {
  const source = '::: \\\n|a|\n^ \\----> %% x\\   \n  b\n:::\n'
  const expected = '::: \\\n| a |\n^ \\----> %% x\\\n  b\n:::\n'
  expect(format(source)).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
  expect(format(expected)).toBe(expected)
})

it('keeps canonical siblings when the title has no start position', () => {
  const source = '::: warning "\\---->"\n|a|\n:::\n'
  const { tree, layout } = parseWithLayout(source)
  const host = ofType(tree.children[0], 'admonition')
  delete ofType(host.title?.[0], 'text').pos
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe(source.replace('|a|', '| a |'))
  expect(result.diagnostics).toEqual([])
})

it('trims a snippet comment when the value has no start position', () => {
  const source = '{$a}: \\----> %% x\\   \n'
  const { tree, layout } = parseWithLayout(source)
  const snippet = ofType(tree.children[0], 'snippet_definition')
  delete ofType(snippet.children[0], 'text').pos
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe('{$a}: \\----> %% x\\\n')
  expect(result.diagnostics).toEqual([])
})

it('uses recovered title positions without reverting a body edit', () => {
  const source = '::: warning "\\---->"\nold\n:::\n'
  const { tree, layout } = parseWithLayout(source)
  const host = ofType(tree.children[0], 'admonition')
  delete ofType(host.title?.[0], 'text').pos
  ofType(ofType(host.children[0], 'paragraph').children[0], 'text').value = 'new'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: source.replace('old', 'new'), diagnostics: [] })
})

it('recovers the terminal break position without copying trailing spaces', () => {
  const source = '|a|\n^ \\---->\\   \n'
  const { tree, layout } = parseWithLayout(source)
  const caption = ofType(tree.children[0], 'table').caption
  const paragraph = ofType(caption?.children[0], 'paragraph')
  delete ofType(paragraph.children.at(-1), 'hard_break').pos
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '| a |\n^ \\---->\\\n', diagnostics: [] })
})

it('borrows title positions even when a sibling with a terminal CR has been replaced', () => {
  const { tree, layout } = parseWithLayout('::: warning "\\---->"\nold\r \n:::\n')
  const host = ofType(tree.children[0], 'admonition')
  delete ofType(host.title?.[0], 'text').pos
  ofType(ofType(host.children[0], 'paragraph').children[0], 'text').value = 'new'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '::: warning "\\---->"\nnew\n:::\n', diagnostics: [] })
})

// carve#8421: C2-W-146 adds no escape to authored text that C2-W-088 restored.
it.each([
  ['::: warning "\\---->"\na ~~c~~ b\n:::\n', '::: warning "\\---->"\na \\~\\~c~~ b\n:::\n'],
  ['::: warning "\\----> ~~c~~"\na ~~c~~ b\n:::\n', '::: warning "\\----> ~~c~~"\na \\~\\~c~~ b\n:::\n'],
  ['| a |\n^ \\----> a ~~c~~ b\n', '| a |\n^ \\----> a ~~c~~ b\n'],
  ['^ \\---->\n', '^ \\---->\n'],
])('escapes the siblings of a restored slot but not its own text in %j', (source, expected) => {
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
})

it('uses the group range in the layout when all positions are disabled', () => {
  const source = '::a[\\---->]\n'
  const { tree, layout } = parseWithLayout(source, { positions: false })
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source, diagnostics: [] })
})

it('finds an unchanged label by its host range after deleting a sibling', () => {
  const { tree, layout } = parseWithLayout('::: warning\nold\n\n::a[\\---->]\n:::\n')
  const host = ofType(tree.children[0], 'admonition')
  host.children.shift()
  const label = ofType(host.children[0], 'leaf_extension')
  delete ofType(label.children[0], 'text').pos
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '::: warning\n::a[\\---->]\n:::\n', diagnostics: [] })
})

it.each([
  ['\\----> _c\\_\n', '\\----> _c\\_\n'],
  ['\\----> \\_a _b_\n', '\\----> \\_a _b_\n'],
  ['| _a _b_ |\n+ more |\n^ \\---->\n', '| \\_a \\_b_ |\n+ more |\n^ \\---->\n'],
  ['|a|\n+ ~~t~~ |\n^ \\---->\n', '| a |\n+ \\~\\~t~~ |\n^ \\---->\n'],
])('respects written escapes and wrap boundaries in %j', (source, expected) => {
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it.each([
  ['| <i> |\n| abc |\n^ \\---->\n', '| \\<i> |\n| abc  |\n^ \\---->\n'],
  ['|\\----> ~~t~~|\n|a|\n', '| \\----> ~~t~~ |\n| a            |\n'],
])('aligns table columns with the final lint spelling in %j', (source, expected) => {
  expect(format(source, { alignTables: true })).toBe(expected)
  expect(format(expected, { alignTables: true })).toBe(expected)
})

it('charges the recovered positions, verification and lint to the shared document budget', () => {
  function recover(spent: number) {
    const { tree, layout } = parseWithLayout('::: warning "\\---->"\na ~~c~~ b\n:::\n', { positions: false })
    const w = createWriter(new Map(), false)
    w.authored = new TextEncoder().encode(layout.source)
    prepareDocumentWriter(w, tree, layout)
    const stats: WriterStats = {
      planned: 0, repaired: 0, differences: [], reasons: new Map(), samples: new Map(), parses: 0, work: [],
    }
    w.work.spent = spent
    writeGroup(w, { path: 'plan', check: true, stats }, tree, 0, true)
    return w
  }
  const recovered = recover(0)
  expect(recovered.losses.entries).toEqual([])
  expect(recovered.work.spent).toBe(recovered.work.chars)
  const limited = recover(WORK_FLOOR - recovered.work.chars + 1)
  expect(limited.losses.entries.map(entry => entry.code)).toContain('writer-refused')
})

it('keeps the direct text and the nested span of a restored paragraph', () => {
  const source = '\\----> <i> [~~c~~]{}\n'
  const expected = source
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
})

it.each([
  ['\\----> =a=\\>\n', '\\----> =a=\\>\n'],
  ['\\----> =a=\\!\n', '\\----> =a=\\!\n'],
  ['|a|\n^ \\----> ~~c~~\n  b\n', '| a |\n^ \\----> ~~c~~\n  b\n'],
  ['|a|\n^ \\---->\n  ~~c~~\n', '| a |\n^ \\---->\n  ~~c~~\n'],
  ['|\\---->|\n+ foo |\n^ ~~t~~\n', '| \\----> |\n+ foo |\n^ \\~\\~t~~\n'],
  ['| \\----> |\n+ b |\n^ ~~c~~\n', '| \\----> |\n+ b |\n^ \\~\\~c~~\n'],
])('uses the verified line boundaries for lint in %j', (source, expected) => {
  const { tree, layout } = parseWithLayout(source, { positions: false })
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: expected, diagnostics: [] })
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), tree)).toBe(true)
})

it('includes a caption beyond the final intervening comment without positions', () => {
  const source = '```\nx\n```\n%% hi\n^ \\---->\n'
  const { tree, layout } = parseWithLayout(source, { positions: false })
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source, diagnostics: [] })
})

it('identifies an unchanged label after a sibling deletion without positions', () => {
  const source = '::: warning\nold\n\n::a[\\---->]\n:::\n'
  const { tree, layout } = parseWithLayout(source, { positions: false })
  ofType(tree.children[0], 'admonition').children.shift()
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: source.replace('old\n\n', ''), diagnostics: [] })
})

function limitedWriter(source: string, remaining: number, check: boolean) {
  const { tree, layout } = parseWithLayout(source)
  const w = createWriter(new Map(), false)
  w.authored = new TextEncoder().encode(layout.source)
  prepareDocumentWriter(w, tree, layout)
  const stats: WriterStats = {
    planned: 0, repaired: 0, differences: [], reasons: new Map(), samples: new Map(), parses: 0, work: [],
  }
  w.work.spent = WORK_FLOOR - remaining
  writeGroup(w, { path: 'plan', check, stats }, tree, 0, true)
  return w
}

it('stops before the first recovered lint parse that would overrun the remaining allowance', () => {
  const w = limitedWriter('::: warning "\\---->"\na ~~c~~ b\n:::\n', 100, true)
  expect(w.work.chars).toBeLessThanOrEqual(100)
  expect(w.losses.entries.map(entry => entry.code)).toContain('writer-refused')
})

it('keeps a zero-parse planned loss when another group spent the document budget', () => {
  const w = limitedWriter('> x\r \r\n', 0, false)
  expect(w.parses).toBe(0)
  expect(w.losses.entries.map(entry => entry.code)).toEqual(['field-unspellable'])
})

it.each([true, false])('keeps both fragments of a cell when editing its caption with positions %s', positions => {
  const { tree, layout } = parseWithLayout('|\\---->|\n+ *foo* |\n^ old\n', { positions })
  const caption = ofType(tree.children[0], 'table').caption
  const paragraph = ofType(caption?.children[0], 'paragraph')
  ofType(paragraph.children[0], 'text').value = 'new'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({
    source: '| \\----> |\n+ *foo* |\n^ new\n', diagnostics: [],
  })
})

it.each([
  ['| \\----> |\n+ /a/    |\n| ~~c~~  |\n', '| \\---->  |\n+ /a/     |\n| \\~\\~c~~ |\n'],
  ['| \\----> |\n+ /a/ ~~c~~ |\n', '| \\---->    |\n+ /a/ ~~c~~ |\n'],
  ['|\\---->|\n+ ~~t~~ |\n', '| \\----> |\n+ ~~t~~  |\n'],
  ['| \\----> ~~t~~ |\n+ foo |\n', '| \\----> ~~t~~ |\n+ foo          |\n'],
  ['|\\---->|\n+ ~~t~~ |\n+ ~~u~~ |\n', '| \\----> |\n+ ~~t~~  |\n+ ~~u~~  |\n'],
])('aligns the final spelling of continued cells in %j', (source, expected) => {
  for (const positions of [true, false]) {
    const { tree, layout } = parseWithLayout(source, { positions })
    expect(writeWithDiagnostics(tree, { layout, alignTables: true })).toMatchObject({ source: expected, diagnostics: [] })
    expect(treesEqual(parse(expected), tree)).toBe(true)
  }
  expect(format(expected, { alignTables: true })).toBe(expected)
})

it('matches a moved label independently of unspellable atom attributes', () => {
  const source = '::: warning\nold\n\n::a[\\---->]\n:::\n'
  const { tree, layout } = parseWithLayout(source, { positions: false })
  const host = ofType(tree.children[0], 'admonition')
  host.children.shift()
  const label = ofType(host.children[0], 'leaf_extension')
  ofType(label.children[1], 'smart_punctuation').lang = 'de'
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe('::: warning\n::a[\\---->]\n:::\n')
  expect(result.diagnostics.map(entry => entry.code)).toEqual(['field-unspellable'])
})

it('distinguishes moved labels with identical text by their extension names', () => {
  const source = '::: warning\n::a[\\----> \\!]\n\n::b[\\----> !]\n:::\n'
  const { tree, layout } = parseWithLayout(source, { positions: false })
  ofType(tree.children[0], 'admonition').children.shift()
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '::: warning\n::b[\\----> !]\n:::\n', diagnostics: [] })
})

it.each(['x\r \n', '::: |\nx\r \ny\n:::\n'])('skips position recovery for a proven CR loss in %j', source => {
  const { tree, layout } = parseWithLayout(source, { positions: false })
  const { output, stats } = writeTreeWithStats(tree, { layout }, 'plan', false)
  expect(stats).toMatchObject({ planned: 1, repaired: 0, parses: 0 })
  expect(output.diagnostics.map(entry => entry.code)).toEqual(['field-unspellable'])
  const w = limitedWriter(source, 0, false)
  expect(w.parses).toBe(0)
  expect(w.losses.entries.map(entry => entry.code)).toEqual(['field-unspellable'])
})

it.each([
  ['| |\n+ \\----> |\n+ text |\n', '| |\n+ \\----> |\n+ text |\n'],
  ['| \\----> |\n+ _x\\_ |\n', '| \\----> |\n+ _x\\_ |\n'],
])('retains the first wrap and the actual escape choices of %j', (source, expected) => {
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it.each([
  ['|\\---->|\n+ *{.c} |\n', '| \\----> *{.c} |\n'],
  ['| \\---->\\ |\n+ ~~t~~ |\n', '| \\---->\\ |\n+ ~~t~~   |\n'],
  ['| \\---->\\ |\n+ abcdefg |\n| ~~xyz~~ |\n', '| \\---->\\   |\n+ abcdefg   |\n| \\~\\~xyz~~ |\n'],
])('uses the normalized rows of %j for lint and alignment', (source, expected) => {
  const options = { normalize: true, alignTables: true }
  expect(format(source, options)).toBe(expected)
  expect(format(expected, options)).toBe(expected)
  expect(format(expected, { alignTables: true })).toBe(expected)
  expect(treesEqual(parse(source), parse(expected))).toBe(true)
})

it('restores a wide cell starting below the main row in content order', () => {
  const source = '| | < |\n+ | text |\n+ \\----> | |\n'
  expect(format(source)).toBe(source)
})

it.each([true, false])('keeps fragments in separate columns on the same row with positions %s', positions => {
  const source = '| | < |\n+ \\----> | *foo* |\n^ old\n'
  const { tree, layout } = parseWithLayout(source, { positions })
  const caption = ofType(tree.children[0], 'table').caption
  const paragraph = ofType(caption?.children[0], 'paragraph')
  ofType(paragraph.children[0], 'text').value = 'new'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: source.replace('old', 'new'), diagnostics: [] })
})

it.each([
  ['| \\----> _a *a |\n+ b* b_ |\n', '| \\----> _a *a |\n+ b* b_ |\n', false],
  ['| ~~x~~ |\n+ %% c\\ |\n^ \\---->\n', '| \\~\\~x~~ |\n+ %% c\\   |\n^ \\---->\n', true],
  ['|\\----> %% a|\n+ foo |\n', '| \\----> %% a |\n+ foo |\n', false],
  ['|\\----> /a|\n+ b/ |\n', '| \\----> /a |\n+ b/ |\n', false],
] as const)('retries recorded rows when normalizing %j would change its tree', (source, expected, alignTables) => {
  expect(format(source, { normalize: true, alignTables })).toBe(expected)
  expect(format(expected, { normalize: true, alignTables })).toBe(expected)
  expect(format(expected, { alignTables })).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
})

it.each(['warning', 'note'])('finds the surviving container after removing a %s without positions', kind => {
  const removed = '::: ' + kind + '\nfoo\n:::\n\n'
  const source = ':::: aside\n' + removed + '::: note\n\\---->\n:::\n::::\n'
  const { tree, layout } = parseWithLayout(source, { positions: false })
  ofType(tree.children[0], 'div').children.shift()
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: source.replace(removed, ''), diagnostics: [] })
})

it('keeps link text and direct text of a restored caption', () => {
  const source = '|a|\n^ \\----> [~~foo~~](url) ~~x~~\n'
  const expected = '| a |\n^ \\----> [~~foo~~](url) ~~x~~\n'
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
})

it('matches reordered positionless containers of the same kind by their contents', () => {
  const source = ':::: aside\n::: note\nfoo\n:::\n\n::: note\n\\---->\n:::\n::::\n'
  const { tree, layout } = parseWithLayout(source, { positions: false })
  ofType(tree.children[0], 'div').children.reverse()
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({
    source: ':::: aside\n::: note\n\\---->\n:::\n\n::: note\nfoo\n:::\n::::\n', diagnostics: [],
  })
})

it.each([
  ['| \\----> /a |\n| ^ |\n+ b/ |\n| ~~x~~ |\n', '| \\----> /a |\n| ^         |\n+ b/        |\n| \\~\\~x~~   |\n'],
  ['| \\----> /a | xyz |\n| ^ | abc |\n+ b/ | z |\n| ~~x~~ | c |\n',
    '| \\----> /a | xyz |\n| ^         | abc |\n+ b/        | z   |\n| \\~\\~x~~   | c   |\n'],
])('recomputes all widths after whole-group recovery in %j', (source, expected) => {
  expect(format(source, { alignTables: true })).toBe(expected)
  expect(format(expected, { alignTables: true })).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
})

it.each([
  ['| \\----> /a | \\! |\n+ b/ | |\n', '| \\----> /a | ! |\n+ b/ | |\n'],
  ['|\\----> %% a|\n+ foo |\n^ hello \\!\n', '| \\----> %% a |\n+ foo |\n^ hello !\n'],
])('tries necessary wraps before borrowing an unrelated spelling in %j', (source, expected) => {
  expect(format(source, { normalize: true })).toBe(expected)
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it.each([
  ['| a |\n+ b | \\----> |\n+ c | foo |\n', '| a | |\n+ b | \\----> |\n+ c | foo |\n'],
  ['\\----> [a <u>][id] <x>\n', '\\----> [a <u>][id] <x>\n'],
  ['|a|\n^ \\----> [~~foo~~\n  bar](url)\n', '| a |\n^ \\----> [~~foo~~\n  bar](url)\n'],
])('preserves authored fragments and reference boundaries in %j', (source, expected) => {
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
})

it('recovers a wide cell whose final fragment precedes its first fragment in the source', () => {
  const source = '| | < |\n+ | *foo* |\n+ \\----> | |\n^ old\n'
  const { tree, layout } = parseWithLayout(source)
  const caption = ofType(tree.children[0], 'table').caption
  const paragraph = ofType(caption?.children[0], 'paragraph')
  ofType(paragraph.children[0], 'text').value = 'new'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: source.replace('old', 'new'), diagnostics: [] })
})

it.each([
  ['|\\----> /a|\n|^|\n+b/|\n|~~xxxxxx~~|\n', '| \\----> /a    |\n| ^            |\n+ b/           |\n| \\~\\~xxxxxx~~ |\n'],
  ['| \\----> /a |{a="|"}\n| ^ |\n+ b/ |\n| ~~x~~ |\n', '| \\----> /a |{a="|"}\n| ^         |\n+ b/        |\n| \\~\\~x~~   |\n'],
])('measures recovered rows with canonical padding outside row attributes in %j', (source, expected) => {
  expect(format(source, { alignTables: true })).toBe(expected)
  expect(format(expected, { alignTables: true })).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
})

it.each([
  ['| \\----> /a |\n| ^ |\n+ b/ |\n^ [~~foo~~][id]\n\n[id]: /url\n', '| \\----> /a |\n| ^ |\n+ b/ |\n^ [~~foo~~][id]\n\n[id]: /url\n'],
  ['| \\----> |\n^ [~~foo~~][id] ~~x~~\n', '| \\----> |\n^ [~~foo~~][id] \\~\\~x~~\n'],
])('preserves verified references outside restored leaves in %j', (source, expected) => {
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it.each([
  ['::: |\n^ cap \\---->\n:::\n', '::: |\n^ cap \\---->\n:::\n'],
  ['::: warning "x\r"\nabc\n:::\n', '::: warning "x\r"\nabc\n:::\n'],
])('uses the physical spelling of %j in unchecked recovery', (source, expected) => {
  const { tree, layout } = parseWithLayout(source)
  expect(writeWithDiagnostics(tree, { layout, check: false })).toMatchObject({ source: expected, diagnostics: [] })
})

it.each([
  ['| *{.c} \\----> |\n+ x* |\n', '| *{.c} \\----> |\n+ x* |\n'],
  ['| \\----> | \\! |\n+ a | %% b |\n', '| \\----> | ! |\n+ a | %% b |\n'],
])('chooses canonical spelling and wraps after the final lint change in %j', (source, expected) => {
  expect(format(source, { normalize: true })).toBe(expected)
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
})

it.each([
  ['| *{.c} \\----> | _a |\n+ x* | b_ |\n', '| *{.c} \\----> | _a |\n+ x* | b_ |\n'],
  ['| *{.c} \\----> ~~a |\n+ b~~ x* |\n', '| *{.c} \\----> ~~a |\n+ b~~ x* |\n'],
  ['| \\----> /a | /c |\n+ b/ | d/ |\n', '| \\----> /a | /c |\n+ b/ | d/ |\n'],
  ['|[~~foo~~][id]|\n^ \\---->\n', '| [\\~\\~foo~~][id] |\n^ \\---->\n'],
])('rechecks escapes in the selected row layout and preserves the resulting reference text in %j', (input, expected) => {
  expect(format(input, { normalize: true })).toBe(expected)
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

it.each([
  ['| \\----> /a ~~ |\n| ^ |\n+ ~~b~~ b/ |\n', '| \\----> /a ~~ |\n| ^ |\n+ ~~b~~ b/ |\n'],
  ['| \\----> /a |\n| ^ |\n+ b/ |\n|  |\n+ x |\n', '| \\----> /a |\n| ^ |\n+ b/ |\n| |\n+ x |\n'],
  ['| \\----> /a [~~y~~]{} |\n| ^ |\n+ b/ |\n', '| \\----> /a [~~y~~]{} |\n| ^ |\n+ b/ |\n'],
  ['| \\----> /a _a |\n| ^ |\n+ b_ b/ |\n', '| \\----> /a _a |\n| ^ |\n+ b_ b/ |\n'],
])('uses the fragment boundaries of a restored group with a spanning cell in %j', (input, expected) => {
  expect(format(input, { normalize: true })).toBe(expected)
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

it.each([
  ['::: aside\n{table}\n```csv\na,b\n```\n\n| \\----> /a |\n| ^ |\n+ b/ |\n:::\n', false,
    '::: aside\n{table}\n```csv\na,b\n```\n\n| \\----> /a |\n| ^ |\n+ b/ |\n:::\n'],
  ['| %% a |\n+ x\\  |\n', true,
    '| %% a |\n+ x\\  |\n'],
  ['| \\----> |\n| ^ |\n+ foo |\n', false,
    '| \\----> |\n| ^ |\n+ foo |\n'],
  ['| \\----> /a | *a |\n+ b/ | *a\\* |\n', true,
    '| \\----> /a | *a |\n+ b/ | \\*a* |\n'],
] as const)('checks the recovered table layout and final spelling of %j', (input, normalize, expected) => {
  expect(format(input, { normalize })).toBe(expected)
  expect(format(expected, { normalize })).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

it('preserves a new cell next to a split cell on the same recorded continuation', () => {
  const input = '| \\----> |\n+ b | \\----> |\n'
  const expected = '| \\----> | |\n+ b | \\----> |\n'
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

it.each([
  ['| *{.c} \\----> | /a |\n+ x* | b/ |\n', '| *{.c} \\----> | /a |\n+ x* | b/ |\n', true, false],
  ['| \\----> /a | /a |\n| ^ | ^ |\n+ b/ | b/ |\n', '| \\----> /a | /a |\n| ^ | ^ |\n+ b/ | b/ |\n', false, false],
  ['| \\----> |\n+ abcdef\\  |\n| test |\n', '| \\---->   |\n+ abcdef\\  |\n| test     |\n', false, true],
] as const)('uses the escapes and break spacing of the final fragment layout in %j', (input, expected, normalize, alignTables) => {
  expect(format(input, { normalize, alignTables })).toBe(expected)
  expect(format(expected, { normalize, alignTables })).toBe(expected)
  expect(format(expected, { alignTables })).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

it('joins edited content when a recorded wrap goes past the covered row', () => {
  const { tree, layout } = parseWithLayout('| a |\n| ^ |\n+ foo |\n')
  const body = ofType(ofType(tree.children[0], 'table').children[0], 'table_body')
  const row = ofType(body.children[0], 'table_row')
  const cell = ofType(row.children[0], 'table_cell')
  ofType(ofType(cell.children[0], 'cell_paragraph').children[0], 'text').value = 'a bar'
  const nodes = layout.nodes.map(node => node.wraps ? { ...node, wraps: node.wraps.map(wrap => ({ ...wrap, line: 2 })) } : node)
  expect(writeWithDiagnostics(tree, { layout: { ...layout, nodes } })).toMatchObject({
    source: '| a bar |\n| ^ |\n+ |\n', diagnostics: [],
  })
})

it('matches a positionless image paragraph by its surviving caption', () => {
  const source = '::: warning\n![x](u)\n^ hello\n\n![x](u)\n^ \\---->\n:::\n'
  const { tree, layout } = parseWithLayout(source, { positions: false })
  ofType(tree.children[0], 'admonition').children.shift()
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({
    source: '::: warning\n![x](u)\n^ \\---->\n:::\n', diagnostics: [],
  })
})

it('keeps the double stars of a restored paragraph across adjacent text nodes', () => {
  const { tree, layout } = parseWithLayout('\\---->\n**bold**\n', { positions: false })
  ofType(tree.children[0], 'paragraph').children.splice(-1, 1, { type: 'text', value: '*' }, { type: 'text', value: '*bold**' })
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '\\---->\n**bold**\n', diagnostics: [] })
})

it.each([
  ['| a | b |\n| ^ | c |\n+ more | d |\n', '| a more | b |\n| ^ | c |\n+ | d |\n'],
  ['| a |\n| ^ |\n| ^ |\n+ more |\n+ text |\n', '| a more text |\n| ^ |\n| ^ |\n+ |\n+ |\n'],
  ['| /a |\n| ^ |\n+ b/ |\n', '| \\/a b/ |\n| ^ |\n+ |\n'],
  ['| /a | \\/x y/ |\n| ^ | ^ |\n+ b/ | z |\n^ \\---->\n', '| /a | \\/x y/ |\n| ^ | ^ |\n+ b/ | z |\n^ \\---->\n'],
])('checks escapes against the selected row layout in %j', (input, expected) => {
  expect(formatWithDiagnostics(input)).toMatchObject({ source: expected, diagnostics: [] })
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

it.each([
  ['old\n\n::b[\\---->]\n', '::b[\\---->]\n'],
  ['::a[\\----> \\!]\n\n::b[\\----> !]\n', '::b[\\----> !]\n'],
  ['old\n\n::: warning "\\---->"\nbody\n:::\n', '::: warning "\\---->"\nbody\n:::\n'],
  ['old\n\n|a|\n^ \\---->\n', '| a |\n^ \\---->\n'],
])('recovers the surviving positionless top-level block in %j', (input, expected) => {
  const { tree, layout } = parseWithLayout(input, { positions: false })
  tree.children.shift()
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: expected, diagnostics: [] })
  expect(treesEqual(parse(expected), tree)).toBe(true)
})

it('recovers multiple positionless groups after a top-level reorder', () => {
  const { tree, layout } = parseWithLayout('::a[\\---->]\n\n::b[\\====>]\n', { positions: false })
  tree.children.reverse()
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({
    source: '::b[\\====>]\n\n::a[\\---->]\n', diagnostics: [],
  })
})

it.each([
  ['| \\----> /a |\n+ b/ |\n| x |\n+ y |\n', '| \\----> /a |\n+ b/ |\n| x y |\n'],
  ['| \\----> /a |\n+ b/ |\n| x |\n+ |\n', '| \\----> /a |\n+ b/ |\n| x |\n'],
  ['| \\----> /a |\n| ^ |\n+ b/ |\n| x |\n+ y |\n', '| \\----> /a |\n| ^ |\n+ b/ |\n| x y |\n'],
  ['| \\----> /a |\n+ b/ |\n| \\----> |\n+ y |\n', '| \\----> /a |\n+ b/ |\n| \\----> y |\n'],
  ['::: warning\n| \\----> /a |\n+ b/ |\n\n| x |\n+ y |\n:::\n',
    '::: warning\n| \\----> /a |\n+ b/ |\n\n| x y |\n:::\n'],
])('joins independent rows beside a required continuation in %j', (input, expected) => {
  expect(formatWithDiagnostics(input, { normalize: true })).toMatchObject({ source: expected, diagnostics: [] })
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

it.each([
  '| \\----> /a |\n+ b/ |\n',
  '| \\----> /a |\n| ^ |\n+ b/ |\n',
  '| \\----> |\n+ *foo* |\n',
])('matches a positionless table and its wrap records after deleting a sibling in %j', source => {
  const { tree, layout } = parseWithLayout('old\n\n' + source, { positions: false })
  tree.children.shift()
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source, diagnostics: [] })
})

it.each([
  ['| \\----> /a |\n+ b/ |\n', '| def~~ |\n+ ~~x~~ |\n', '| def~~ ~~x~~ |\n'],
  ['| %% a |\n+ b |\n', '| x |\n+ y |\n', '| x y |\n'],
  ['| %% a |\n+ b |\n', '| x |\n+ ~~y~~ |\n', '| x \\~\\~y~~ |\n'],
])('rechecks lint after joining independent rows following %j', (required, rows, joined) => {
  const expected = required + joined
  expect(formatWithDiagnostics(required + rows, { normalize: true })).toMatchObject({ source: expected, diagnostics: [] })
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), parse(required + rows))).toBe(true)
})

const lazyNote = '[^a]: *a\n{*\n- (*\n\n  '

it.each([true, false])('keeps edited block comment attributes beside lazy lines with positions %s', positions => {
  const source = lazyNote + '%%%\n  hello\n  %%%\n'
  const { tree, layout } = parseWithLayout(source, { positions })
  const note = ofType(tree.children[0], 'footnote')
  ofType(note.children[1], 'comment').lang = 'de'
  const result = writeWithDiagnostics(tree, { layout })
  expect(result).toMatchObject({ source: lazyNote + '{:de}\n  %%%\n  hello\n  %%%\n', diagnostics: [] })
  expect(treesEqual(parse(result.source), tree)).toBe(true)
})

it.each([true, false])('writes the plus-free sibling of a restored paragraph with positions %s', positions => {
  const { tree, layout } = parseWithLayout(lazyNote + '- +\nx\n', { positions })
  const result = writeWithDiagnostics(tree, { layout })
  expect(result).toMatchObject({ source: lazyNote + '- x\n', diagnostics: [] })
  expect(format(result.source)).toBe(result.source)
})

it('does not infer omitted table layout from the source while matching another slot', () => {
  const { tree, layout } = parseWithLayout('::a[\\---->]\n\n| a |\n+ b |\n', { positions: false })
  const result = writeWithDiagnostics(tree, { layout: { ...layout, nodes: [] } })
  expect(result).toMatchObject({ source: '::a[\\---->]\n\n| a b |\n', diagnostics: [] })
})

it('retains explicit wrap choices when the caller omits the table entry', () => {
  const { tree, layout } = parseWithLayout('::a[\\---->]\n\n| a b |\n+ c |\n', { positions: false })
  const nodes = layout.nodes.filter(entry => !entry.sourceFormat).map(entry => entry.wraps
    ? { ...entry, wraps: entry.wraps.map(wrap => ({ ...wrap, offset: 2 })) } : entry)
  expect(writeWithDiagnostics(tree, { layout: { ...layout, nodes } })).toMatchObject({
    source: '::a[\\---->]\n\n| a |\n+ b c |\n', diagnostics: [],
  })
})

it.each(['|a|x|\n  +b|', '|a|\n  +b|x|'])('aligns the full logical row after lazy recovery in %j', row => {
  const { tree, layout } = parseWithLayout(lazyNote + row + '\n  |abc|def|\n', { positions: false })
  const result = writeWithDiagnostics(tree, { layout, alignTables: true })
  const expected = row.startsWith('|a|x|') ? '| a   | x   |\n  + b   |     |' : '| a   |     |\n  + b   | x   |'
  expect(result).toMatchObject({ source: lazyNote + expected + '\n  | abc | def |\n', diagnostics: [] })
  expect(format(result.source, { alignTables: true })).toBe(result.source)
})

it('leaves the glued quote marker inside a braced comment to the kind rescue (CC-3453)', () => {
  const input = '> /{=\\`{//`{%\n>%}'
  const expected = '> /\\{=\\`\\{\\//\\`{%\n> > %}\n'
  expect(format(input)).toEqual(writtenAs(expected))
  expect(format(expected)).toBe(expected)
})

it('retains the loss of an edited standalone line comment attribute', () => {
  const { tree, layout } = parseWithLayout('::: warning\n%% hi\n\nplain\n:::\n')
  const host = ofType(tree.children[0], 'admonition')
  ofType(host.children[0], 'comment').lang = 'de'
  expect(writeWithDiagnostics(tree, { layout }).diagnostics).toMatchObject([
    { code: 'structure-unspellable', path: '/children/0/children/0' },
  ])
})

it('matches a positionless label by its attributes when both labels have the same inline text', () => {
  const source = '::a[\\----> \\!]{#one}\n\n::a[\\----> !]{#two}\n'
  const { tree, layout } = parseWithLayout(source, { positions: false })
  tree.children.shift()
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '::a[\\----> !]{#two}\n', diagnostics: [] })
})

it.each(['foo', '\\---->'])('does not disturb a different table when recovering label %j', label => {
  const { tree, layout } = parseWithLayout(`::a[${label}]\n\nold\n\n| a |\n+ b |\n`, { positions: false })
  tree.children.splice(1, 1)
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: `::a[${label}]\n\n| a b |\n`, diagnostics: [] })
})

it.each(['*', '/'])('keeps the text of restored multiline %s pairs', mark => {
  const input = `|a|\n^ \\----> ${mark}~~x~~\n  y${mark}\n`
  const expected = `| a |\n^ \\----> ${mark}~~x~~\n  y${mark}\n`
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(input), parse(expected))).toBe(true)
})

it.each(['%% a', '\\----> /a'])('drops an emptied continuation after normalizing beside %j', prefix => {
  const first = `| ${prefix} |\n+ ${prefix.startsWith('%') ? 'b' : 'b/'} |\n`
  const input = first + '| x |\n+ | \\----> |\n'
  const expected = first + '| x | \\----> |\n'
  expect(format(input, { normalize: true })).toBe(expected)
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(treesEqual(parse(input), parse(expected))).toBe(true)
})

it('preserves the diagnostic for a proxy-backed inline atom with or without a sidecar', () => {
  const { tree, layout } = parseWithLayout('... foo\n')
  const paragraph = ofType(tree.children[0], 'paragraph')
  const atom = ofType(paragraph.children[0], 'smart_punctuation')
  atom.lang = 'de'
  paragraph.children[0] = new Proxy(atom, {})
  for (const options of [{ layout }, {}]) {
    expect(writeWithDiagnostics(tree, options)).toMatchObject({
      source: '... foo\n', diagnostics: [{ code: 'field-unspellable', path: '/children/0/children/0/lang' }],
    })
    expect(atom.lang).toBe('de')
  }
})

it.each([
  ['| \\<i> |\n| ^ |\n+ b |\n', '| \\<i> |\n| ^ |\n+ b |\n'],
  ['| a |\n| ^ |\n+ \\<i> |\n', '| a |\n| ^ |\n+ \\<i> |\n'],
])('escapes the tags reported on a line of a joined row in %j', (rows, expected) => {
  const sibling = '| \\----> /a |\n+ b/ |\n'
  expect(formatWithDiagnostics(rows + sibling)).toMatchObject({ source: expected + sibling, diagnostics: [] })
})

it('matches a positionless table by its surviving caption after a cell edit', () => {
  const { tree, layout } = parseWithLayout('| c |\n\n| old |\n^ \\---->\n', { positions: false })
  tree.children.shift()
  const table = ofType(tree.children[0], 'table')
  const body = ofType(table.children[0], 'table_body')
  const cell = ofType(body.children[0], 'table_row').children[0]!
  ofType(ofType(cell.children[0], 'cell_paragraph').children[0], 'text').value = 'new'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '| new |\n^ \\---->\n', diagnostics: [] })
})

it('matches an edited positionless container by a surviving body slot', () => {
  const input = '::: warning "other"\nx\n:::\n\n::: warning "old"\n\\---->\n:::\n'
  const { tree, layout } = parseWithLayout(input, { positions: false })
  tree.children.shift()
  ofType(ofType(tree.children[0], 'admonition').title?.[0], 'text').value = 'new'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '::: warning "new"\n\\---->\n:::\n', diagnostics: [] })
})

it.each([
  ['| a b |\n+ c \\----> |\n', 2, '| a |\n+ b c \\----> |\n'],
  ['| a b |\n+ c \\----> |\n', 0, '| |\n+ a b c \\----> |\n'],
  ['| é \\! |\n+ c \\----> |\n', 3, '| é |\n+ \\! c \\----> |\n'],
  ['| a |\n+ b c \\----> |\n', 4, '| a b |\n+ c \\----> |\n'],
  ['| *x y* a b |\n+ c \\----> |\n', 3, '| *x y* a |\n+ b c \\----> |\n'],
] as const)('uses the supplied UTF-8 wrap offset for recovered spelling %j at %i', (rows, offset, expected) => {
  const { tree, layout } = parseWithLayout(rows + '^ old\n')
  const caption = ofType(tree.children[0], 'table').caption!
  ofType(ofType(caption.children[0], 'paragraph').children[0], 'text').value = 'new'
  const nodes = layout.nodes.map(entry => entry.wraps
    ? { ...entry, wraps: entry.wraps.map(wrap => ({ ...wrap, offset })) } : entry)
  const result = writeWithDiagnostics(tree, { layout: { ...layout, nodes } })
  expect(result).toMatchObject({ source: expected + '^ new\n', diagnostics: [] })
  expect(treesEqual(parse(result.source), tree)).toBe(true)
})

it.each(['*', '/'])('keeps a bare %s before attributes in a restored multiline caption', marker => {
  const input = `| a |\n^ \\----> ${marker}{.c}\n  b\n`
  expect(formatWithDiagnostics(input)).toMatchObject({ source: input, diagnostics: [] })
})

it('reports proxy-backed attribute loss even for a null-prototype attribute record', () => {
  const { tree, layout } = parseWithLayout('... foo\n')
  const paragraph = ofType(tree.children[0], 'paragraph')
  const atom = ofType(paragraph.children[0], 'smart_punctuation')
  atom.attrs = { classes: ['foo'] }
  Object.setPrototypeOf(atom.attrs, null)
  paragraph.children[0] = new Proxy(atom, {})
  for (const options of [{ layout }, {}]) {
    expect(writeWithDiagnostics(tree, options)).toMatchObject({
      source: '... foo\n', diagnostics: [{ code: 'field-unspellable', path: '/children/0/children/0/attrs' }],
    })
    expect(atom.attrs.classes).toEqual(['foo'])
  }
})

it('maps the original syntax after adjacent text nodes to the requested wrap', () => {
  const { tree, layout } = parseWithLayout('| a b |\n+ c \\----> |\n')
  const body = ofType(ofType(tree.children[0], 'table').children[0], 'table_body')
  const cell = ofType(body.children[0], 'table_row').children[0]!
  const paragraph = ofType(cell.children[0], 'cell_paragraph')
  paragraph.children.splice(0, 1, { type: 'text', value: 'a b' }, { type: 'text', value: ' c -' })
  const nodes = layout.nodes.map(entry => entry.wraps
    ? { ...entry, wraps: entry.wraps.map(wrap => ({ ...wrap, offset: 2 })) } : entry)
  expect(writeWithDiagnostics(tree, { layout: { ...layout, nodes } })).toMatchObject({
    source: '| a |\n+ b c \\----> |\n', diagnostics: [],
  })
})

it.each(['', '\n', '\r\n'])('uses a supplied continuation on the last row ending in %j', ending => {
  const { tree, layout } = parseWithLayout('| \\----> |' + ending)
  const row = '/children/0/children/0/children/0'
  const cell = row + '/children/0'
  const nodes = [...layout.nodes,
    { path: row, startOffset: 0, endOffset: 10, continuationLines: 1 },
    { path: cell, startOffset: 1, endOffset: 9, wraps: [{ line: 1, path: cell + '/children/0/children/0', offset: 0 }] },
  ]
  expect(writeWithDiagnostics(tree, { layout: { ...layout, nodes } })).toMatchObject({
    source: '| |\n+ \\----> |\n', diagnostics: [],
  })
})

it('takes a joining space from the preceding text node at a split-node wrap', () => {
  const { tree, layout } = parseWithLayout('| a b |\n+ c \\----> |\n')
  const body = ofType(ofType(tree.children[0], 'table').children[0], 'table_body')
  const cell = ofType(body.children[0], 'table_row').children[0]!
  const paragraph = ofType(cell.children[0], 'cell_paragraph')
  paragraph.children.splice(0, 1, { type: 'text', value: 'a ' }, { type: 'text', value: 'b c -' })
  const nodes = layout.nodes.map(entry => entry.wraps ? { ...entry,
    wraps: entry.wraps.map(wrap => ({ ...wrap, offset: 0, path: wrap.path.replace(/0$/, '1') })),
  } : entry)
  expect(writeWithDiagnostics(tree, { layout: { ...layout, nodes } })).toMatchObject({
    source: '| a |\n+ b c \\----> |\n', diagnostics: [],
  })
})

it.each([
  ['| \\*a |\n+ \\*a* |\n', '| \\*a \\*a* |\n'],
  ['| *a |\n+ \\*a* |\n', '| \\*a \\*a* |\n'],
  ['| \\/a |\n+ \\/a/ |\n', '| \\/a \\/a/ |\n'],
  ['| |\n+ \\  |\n', '| \\  |\n'],
])('keeps normalized rows stable beside a required continuation for %j', (row, joined) => {
  const required = '| %% a |\n+ b |\n'
  const expected = required + joined
  expect(formatWithDiagnostics(required + row, { normalize: true })).toMatchObject({ source: expected, diagnostics: [] })
  expect(format(expected)).toBe(expected)
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(treesEqual(parse(required + row), parse(expected))).toBe(true)
})
