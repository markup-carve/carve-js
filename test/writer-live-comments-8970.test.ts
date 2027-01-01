// C2-W-117: behind a text over a blank line, a text that spells a comment or an extension takes the backslash, and the one
// of the tree beside it stays (carve#8969, carve#8970).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { usedExtensions } from './support/tree.ts'

type Top = DocumentNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const comment = (form: 'line' | 'braced', value: string): Inline => ({ type: 'comment', form, value })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const link = (href: string, value: string): Inline => ({ type: 'link', href, children: [text(value)] })
const core = (name: string, ...children: Inline[]): Inline => ({ type: 'inline_extension', name, children })
const sourced = (body: string): Inline => ({
  type: 'inline_extension', name: 'x.y', version: '1', children: [], fallback: [text('q')], source: { form: 'inline', name: 'wiki', body },
})
const paragraph = (...children: Inline[]): Block & Top => ({ type: 'paragraph', children })

const EXTENSIONS = [{ name: 'x.y', version: '1', required: false, slots: [] }]

/** The source, and the path of each loss without `children`. */
function write(...children: Top[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', extensions: usedExtensions(EXTENSIONS, children), children })
  return [source, diagnostics.map(({ path }) => (path ?? '').replaceAll('/children', ''))]
}

/** Checks one paragraph whose texts at `lost` lose their values. */
function check(inlines: Inline[], source: string, ...lost: number[]): void {
  expect(write(paragraph(...inlines))).toEqual([source, lost.map((at) => `/0/${at}/value`)])
}

describe('a comment that a text spells beside a loss', () => {
  it.each([
    [' {% bob %} x', ' \\{% bob %} x'],
    [' {%%} x', ' \\{%%} x'],
    [' {% *m* {.x} %} x', ' \\{% \\*m* {.x} %} x'],
    [' {% a %} {% b %} x', ' \\{% a %} \\{% b %} x'],
  ])('takes the backslash in %j', (behind, escaped) => {
    check([text('a\n\nb'), text(behind)], `a\n\nb${escaped}\n`, 0)
    check([text(`a\n\nb${behind}`)], `a\n\nb${escaped}\n`, 0)
  })

  it('takes the backslash where two texts open a line comment', () => {
    check([text('c\n\nd 50 %'), text('%%   see')], 'c\n\nd 50 \\%%%   see\n', 0)
  })

  it('takes the backslash over two lines', () => {
    check([text('a\n\nb'), text(' {% bob\nbar %} x')], 'a\n\nb \\{% bob\nbar %} x\n', 0, 1)
  })

  it('has no report for the blank at the end of its block', () => {
    check([text('a\n\nb'), text(' {% bob %} x ')], 'a\n\nb \\{% bob %} x\n', 0)
  })

  it('has no report in a block beside the split one', () => {
    const split = paragraph(text('t\n\nz '), text('@amy {% %} `c` x'))
    const quote: Top = { type: 'block_quote', children: [split, paragraph(text('`c`  {%%} see '))] }
    expect(write(quote)).toEqual(['> t\n>\n> z \\@amy \\{% %} \\`c` x\n>\n> \\`c`  \\{%%} see\n', ['/0/0/0/value']])
  })

  it('keeps the report that stands for a lost node beside the text', () => {
    expect(write(paragraph({ type: 'code', value: '' }, text(':wiki[a] {% %}'))))
      .toEqual(['``\\:wiki[a] \\{% %}\n', ['/0/1/value']])
  })

  it('has no report in a cell beside a lost link', () => {
    const children: Inline[] = [{ type: 'link', href: 'a b\nc', children: [text('L')] }, text('u'), text('{% bob %} y ')]
    const table: Top = { type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body', children: [
      { type: 'table_row', children: [{ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] }] },
    ] }] }
    expect(write(table)).toEqual(['| [L](a b c)u\\{% bob %} y |\n', ['/0/0/0/0/0/0']])
  })

  it('takes the backslash next to another node', () => {
    check([text('a\n\nb '), strong(text('m')), text(' {% bob %} x')], 'a\n\nb *m* \\{% bob %} x\n', 0)
    check([text('a\n\nb {% bob %} '), strong(text('m'))], 'a\n\nb \\{% bob %} *m*\n', 0)
  })

  it('takes the backslash in a mark', () => {
    const inlines = [text('a\n\nb '), strong(text('m {% bob %} n'))]
    check(inlines, 'a\n\nb *m \\{% bob %} n*\n', 0)
  })

  it('takes the backslash in another host', () => {
    const quote: Top = { type: 'block_quote', children: [paragraph(text('a\n\nb'), text(' {% bob %} x'))] }
    expect(write(quote)).toEqual(['> a\n>\n> b \\{% bob %} x\n', ['/0/0/0/value']])
    expect(write(paragraph(text('a\n\nb')), paragraph(text('see {% bob %} x'))))
      .toEqual(['a\n\nb\n\nsee \\{% bob %} x\n', ['/0/0/value']])
  })
})

describe('a comment of the tree beside a loss', () => {
  it('stays next to a text that spells it', () => {
    const bob = comment('braced', 'bob')
    check([text('a\n\nb {% bob %} '), bob, text(' x')], 'a\n\nb \\{% bob %} {% bob %} x\n', 0)
    check([text('a\n\nb '), bob, text(' {% bob %} x')], 'a\n\nb {% bob %} \\{% bob %} x\n', 0)
    check([text('a\n\n12. b '), bob, text(' {% bob %} x')], 'a\n\n12\\. b {% bob %} \\{% bob %} x\n', 0)
  })

  it('is reported only where the source lacks its value', () => {
    const split = text('a\n\nb ')
    check([split, comment('braced', ''), comment('braced', ''), text(' x')], 'a\n\nb {%%}{%%} x\n', 0)
    check([split, comment('line', 'n'), { type: 'soft_break' }, text('x')], 'a\n\nb  %% n\nx\n', 0)
    expect(write(paragraph(split, comment('line', 'n'), text(' x')))).toEqual(['a\n\nb  %% n x\n', ['/0/0/value', '/0/1', '/0/2/value']])
  })

  it('is no loss in the paragraph behind the split one', () => {
    const behind = [text('b '), core('k', text('q')), text(' {% bob %} x')]
    expect(write(paragraph(text('t\n\nz')), paragraph(...behind))).toEqual(['t\n\nz\n\nb :k[q] \\{% bob %} x\n', ['/0/0/value']])
    // A letter in front takes the extension, which is the loss there.
    const beside = [text('y'), core('k', text('q')), text(' {% bob %} x')]
    expect(write(paragraph(text('t\n\nz')), paragraph(...beside))).toEqual(['t\n\nz\n\ny:k[q] \\{% bob %} x\n', ['/0/0/value', '/1/1']])
  })

  it('stays where its value holds a closer', () => {
    const inlines = [text('a\n\nb {% q %} '), comment('braced', 'c %} d'), text(' x')]
    expect(write(paragraph(...inlines))).toEqual(['a\n\nb \\{% q %} {% c %} d %} x\n', ['/0/0/value', '/0/1']])
  })

  it('stays behind a line comment', () => {
    const inlines = [text('a\n\nb {% bob %}'), comment('line', 'abc'), { type: 'soft_break' } as const, comment('braced', 'bob'), text(' x')]
    check(inlines, 'a\n\nb \\{% bob %} %% abc\n{% bob %} x\n', 0)
  })

  it('stays where the writer adds it to an empty term', () => {
    const list: Top = { type: 'definition_list', children: [
      { type: 'definition_term', children: [] },
      { type: 'definition_description', children: [paragraph(text('a\n\nb {% bob %} x'))] },
    ] }
    expect(write(list)).toEqual([':: %%\n: a\n\n  b \\{% bob %} x\n', ['/0/0', '/0/1/0/0/value']])
  })
})

describe('a node beside a text that spells it, behind a split text', () => {
  it.each(['1', '12', '123', '1234567'])('keeps an extension in front of the list number %s', (number) => {
    const inlines = [text('t\n\nz :k[a] '), core('k', text('a')), text(` e\n\n${number}. ab`)]
    check(inlines, `t\n\nz \\:k[a] :k[a] e\n\n${number}\\. ab\n`, 0, 2)
  })

  it.each([['1', '12'], ['12', '1'], ['12', '12'], ['123', '7']])('keeps an extension between the list numbers %s and %s', (first, last) => {
    const front = `t\n\n${first}. ab\n\nz `
    const source = (middle: string): string => `t\n\n${first}\\. ab\n\nz ${middle} e\n\n${last}\\. ab\n`
    const written = (...inlines: Inline[]): string => write(paragraph(...inlines))[0]
    expect(written(text(front), core('k', text('a')), text(` :k[a] e\n\n${last}. ab`))).toBe(source(':k[a] \\:k[a]'))
    expect(written(text(`${front}:k[a] `), core('k', text('a')), text(` e\n\n${last}. ab`))).toBe(source('\\:k[a] :k[a]'))
    expect(written(text(front), sourced('*m*'), text(` :wiki[*m*] e\n\n${last}. ab`))).toBe(source(':wiki[*m*] \\:wiki[\\*m*]'))
  })

  it('keeps a mark in an extension', () => {
    const inlines = [text('a\n\n12. ab :k[*m*] '), core('k', strong(text('m'))), text(' x')]
    expect(write(paragraph(...inlines))[0]).toBe('a\n\n12\\. ab \\:k[\\*m*] :k[*m*] x\n')
    check([text('a\n\nb '), core('k', text('*m*')), text(' :k[*m*] x')], 'a\n\nb :k[\\*m*] \\:k[\\*m*] x\n', 0)
  })

  it('keeps a node in an extension', () => {
    const mention: Inline = { type: 'mention', kind: 'user', target: 'longname' }
    check([text('a\n\nb :k[@longname] '), core('k', mention)], 'a\n\nb \\:k[\\@longname] :k[@longname]\n', 0)
    check([text('a\n\nb :k[[OK](ka)] '), core('k', link('ka', 'OK'))], 'a\n\nb \\:k[[OK\\](ka)] :k[[OK](ka)]\n', 0)
  })

  it('tells nodes without a letter apart by the signs in front', () => {
    check([text('a\n\nb '), strong(text('!')), text(' *x*')], 'a\n\nb *!* \\*x*\n', 0)
    check([text('a\n\nb *x* '), strong(text('!'))], 'a\n\nb \\*x* *!*\n', 0)
    check([text('a\n\nb [?](#) ! '), link('#', '?'), text(' ! z')], 'a\n\nb \\[?](#) ! [?](#) ! z\n', 0)
    for (const [spelled, escaped] of [['*!*', '\\*!*'], ['*?*', '\\*?*']] as const) {
      check([text(`a\n\nb ${spelled} `), strong(text('!'))], `a\n\nb ${escaped} *!*\n`, 0)
      const marks = [text('a\n\nb '), strong(text('!')), text(' '), strong(text('!')), text(` ${spelled} `), strong(text('?'))]
      check(marks, `a\n\nb *!* *!* ${escaped} *?*\n`, 0)
    }
    check([text('a\n\nb '), link('#', '?'), text(' *!* '), strong(text('!'))], 'a\n\nb [?](#) \\*!* *!*\n', 0)
  })

  it('is no link that a text in a link of the tree spells', () => {
    const inlines = [text('a\n\nb '), link('u', '- ![i](s)'), text(' z')]
    check(inlines, 'a\n\nb [- !\\[i\\](s)](u) z\n', 0)
    // The link starts at the second bracket, so its text has lost the first one (C2-W-117).
    expect(write(paragraph(text('a\n\nb '), link('u', '[L](v)')))).toEqual(['a\n\nb [[L\\](v)](u)\n', ['/0/0/value', '/0/1/0/value']])
  })
})

describe('a node with attributes beside a text that spells one', () => {
  const attrs = { classes: ['x'] }

  it('is the one that the tree holds', () => {
    const marked: Inline = { type: 'link', href: '#', children: [text('!')], attrs }
    check([text('a\n\nb [?](#) '), marked], 'a\n\nb \\[?](#) [!](#){.x}\n', 0)
    check([text('a\n\nb '), marked, text(' [?](#)')], 'a\n\nb [!](#){.x} \\[?](#)\n', 0)
    const code: Inline = { type: 'code', value: '!', attrs }
    check([text('a\n\nb `!` '), code], 'a\n\nb \\`!\\` `!`{.x}\n', 0)
  })

  it('takes no attribute that a text spells', () => {
    check([text('a\n\nb '), link('#', '!'), text('{.x} [!](#)')], 'a\n\nb [!](#)\\{.x} \\[!](#)\n', 0)
  })

  it('stands behind the attributes of its block', () => {
    const inlines = [text('a\n\nb *a* '), strong(text('a'))]
    expect(write({ ...paragraph(...inlines), attrs })).toEqual(['{.x}\na\n\nb \\*a* *a*\n', ['/0/0/value']])
  })
})

describe('the report of a text that spells a comment', () => {
  it('stays for a line end that the source loses', () => {
    check([text('{% x %}\n')], '\\{% x %}\n', 0)
    const children = [strong(text('a\nb {% x %}'))]
    const table: Top = { type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body', children: [
      { type: 'table_row', children: [{ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] }] },
    ] }] }
    expect(write(table)).toEqual(['| *a b \\{% x %}* |\n', ['/0/0/0/0/0/0/0/value']])
  })

  it('leaves an empty line comment of the tree in another block', () => {
    const blocks = [paragraph(text('a'), comment('line', ''), text(' hello')), paragraph(text('{% q %}'))]
    expect(write(...blocks)[0]).toBe('a %% hello\n\n\\{% q %}\n')
    const empty = [paragraph(text('a\n\nb {%%} c')), paragraph(text('a'), comment('line', ''), text(' hello'))]
    expect(write(...empty)[0]).toBe('a\n\nb \\{%%} c\n\na %% hello\n')
  })

  it('stays for an empty comment that a line comment takes in', () => {
    const inlines = [text('y'), comment('line', ''), { type: 'soft_break' } as const, comment('line', ''), text('a\n\nz')]
    expect(write(paragraph(...inlines))).toEqual(['y %%\n%%a\n\nz\n', ['/0/3/value', '/0/4/value']])
  })

  it('leaves no line comment live that a text spells on its own line', () => {
    const heading: Top = { type: 'heading', level: 1, children: [text('a\n\nb'), { type: 'soft_break' }, text('%%')] }
    expect(write(heading)).toEqual(['= a\n\n  b\n\\%%\n', ['/0/0/value']])
  })

  it('leaves the comment that the writer adds to an empty term or description', () => {
    const list = (term: Inline[], ...body: (Block & Top)[]): Top => ({ type: 'definition_list', children: [
      { type: 'definition_term', children: term }, { type: 'definition_description', children: body },
    ] })
    expect(write(list([], paragraph(text('! {% x %}'))))).toEqual([':: %%\n: ! \\{% x %}\n', ['/0/0']])
    expect(write(list([], paragraph(text('%% a'))))).toEqual([':: %%\n: \\%% a\n', ['/0/0']])
    expect(write(list([], paragraph(text('!\n\n! {% x %}'))))[0]).toBe(':: %%\n: !\n\n  ! \\{% x %}\n')
    expect(write(list([text('x')]), paragraph(text('! {% y %}')))[0]).toBe(':: x\n: %%\n\n! \\{% y %}\n')
  })
})
