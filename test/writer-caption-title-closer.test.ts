// Three writer repairs: a lint escape in a caption, a title that ends in a hard break, and the closer of a restored div.
import { describe, expect, it } from 'vitest'
import { format, formatWithDiagnostics, lint, parse, write, writeWithDiagnostics } from '../src/index.ts'

describe('C2-W-146, C2-W-107: an unclosed mark in a caption takes its backslash (carve-js#6778)', () => {
  it.each([
    ['> q\n^ g *d\n', '> q\n^ g \\*d\n'],
    ['| a |\n^ g *d\n', '| a |\n^ g \\*d\n'],
    ['![a](u)\n^ g *d\n', '![a](u)\n^ g \\*d\n'],
    ['```\nx\n```\n^ g *d\n', '```\nx\n```\n^ g \\*d\n'],
    ['```\nx\n```\n^ g `*d` *e\n', '```\nx\n```\n^ g `*d` \\*e\n'],
    ['- > q\n  ^ g *d\n', '- > q\n  ^ g \\*d\n'],
    ['> q\n^ g /d x\n', '> q\n^ g \\/d x\n'],
    ['> q\n^ g *d\n  h *e\n', '> q\n^ g *d\n  h \\*e\n'],
  ])('writes %j with the backslash, which lints clean', (source, expected) => {
    expect(lint(source).map((entry) => entry.code)).toContain('unclosed-inline-emphasis')
    expect(format(source)).toBe(expected)
    expect(format(expected)).toBe(expected)
    expect(write(parse(source))).toBe(expected)
    expect(lint(expected).map((entry) => entry.code)).not.toContain('unclosed-inline-emphasis')
  })
})

describe('C2-W-040, C2-I-102: a title that ends in a hard break (carve#8455)', () => {
  it.each([
    ['::: "\\ "\na', '::: "\\ "\na\n:::\n'],
    ['::: "x\\ "\na\n:::\n', '::: "x\\ "\na\n:::\n'],
    ['::: warning "x\\ "\na\n:::\n', '::: warning "x\\ "\na\n:::\n'],
    ['::: "x\\\t"\na\n:::\n', '::: "x\\ "\na\n:::\n'],
    ['::: tip "x\\   " [g]\na\n:::\n', '::: tip "x\\ " [g]\na\n:::\n'],
    ['::: "x\\\\\\ "\na\n:::\n', '::: "x\\\\\\ "\na\n:::\n'],
  ])('writes the tree of %j without a source, with no loss', (source, expected) => {
    const written = writeWithDiagnostics(parse(source))
    expect(written.source).toBe(expected)
    expect(written.diagnostics).toEqual([])
    expect(format(source)).toBe(expected)
    expect(format(source, { normalize: true })).toBe(expected)
    expect(format(expected)).toBe(expected)
  })

  it('still leaves out a title with a break that has content behind it', () => {
    const tree = parse('::: "x"\na\n:::\n')
    const div = tree.children[0]
    if (div?.type !== 'div') throw new Error('no div')
    for (const title of [
      [{ type: 'text', value: 'x' }, { type: 'hard_break' }, { type: 'text', value: 'y' }],
      [{ type: 'text', value: 'x' }, { type: 'soft_break' }],
    ] as const) {
      div.title = [...title]
      const written = writeWithDiagnostics(tree)
      expect(written.source).toBe(':::\na\n:::\n')
      expect(written.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([['field-unspellable', '/children/0/title']])
    }
  })
})

describe('C2-W-033: a restored group below an open fence takes the closer (carve#8459)', () => {
  it.each([
    [':::\n> - [\n- ][]', ':::\n> - [\n- ][]\n:::\n'],
    [':::\n> - [\n- ][]\n', ':::\n> - [\n- ][]\n:::\n'],
    [':::\n> - ![\n- ][]', ':::\n> - ![\n- ][]\n:::\n'],
    [':::\n> - [x\n- ][]', ':::\n> - [x\n- ][]\n:::\n'],
    [':::\na\n\n> - [\n- ][]', ':::\na\n\n> - [\n- ][]\n:::\n'],
    ['::::\n:::\n> - [\n- ][]\n:::', '::::\n:::\n> - [\n- ][]\n:::\n::::\n'],
    ['> :::\n> > - [\n> - ][]', '> :::\n> > - [\n> - ][]\n> :::\n'],
    ['- :::\n  > - [\n  - ][]', '- :::\n  > - [\n  - ][]\n  :::\n'],
    ['::: warning "t"\n> - [\n- ][]', '::: warning "t"\n> - [\n- ][]\n:::\n'],
  ])('closes the fence of %j on the first pass', (source, expected) => {
    const first = formatWithDiagnostics(source)
    expect(first.source).toBe(expected)
    expect(first.diagnostics.map((entry) => entry.code)).toEqual(['unclosed-container-fence'])
    expect(formatWithDiagnostics(expected)).toEqual({ source: expected, diagnostics: [] })
  })
})

describe('the same three repairs in their neighbor shapes', () => {
  it('normalizes the opener of a restored group in the pass that closes it (C2-W-003)', () => {
    const first = format(':::   foo\n> - [\n- ][]')
    expect(first).toBe('::: foo\n> - [\n- ][]\n:::\n')
    expect(format(first)).toBe(first)
  })

  it.each([
    [':::: \\\n::: "x\\ "\na\n:::\n::::\n'],
    [':::: \\\n::: "x\\\\\\ "\na\n:::\n::::\n'],
  ])('keeps the break of a title inside a hard-break block in %j', (source) => {
    expect(writeWithDiagnostics(parse(source))).toEqual({ source, diagnostics: [] })
    expect(format(source)).toBe(source)
  })

  it('reads the caption of a code block as lint does, code spans included', () => {
    const source = '```\nx\n```\n^ g *d `*a`\n'
    expect(lint(source)).toEqual([])
    expect(format(source)).toBe(source)
    expect(format('> q\n^ g *d `*a`\n')).toBe('> q\n^ g \\*d `*a`\n')
  })
})

describe('C2-W-088, C2-W-125: one backslash per mark that would open (carve#8444)', () => {
  it('escapes the opener and the attribute brace and leaves the closing star', () => {
    const expected = '\\*--\\{k="v"}*\n'
    expect(format('*--{k="v"\\}\\*')).toBe(expected)
    expect(format(expected)).toBe(expected)
  })
})
