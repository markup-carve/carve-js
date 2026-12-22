import { describe, expect, it } from 'vitest'
import { details } from '../extensions/blocks/details.ts'
import { lint } from '../lint/lint.ts'
import { formatWithDiagnostics, parse, parseWithLayout, render, writeWithDiagnostics } from '../public/index.ts'
import { mermaid } from '../src/extensions/standard/fenced-render.ts'
import { documentOf } from './support/tree.ts'

const found = (source: string) => lint(source).map(d => [d.code, d.path, d.range?.startOffset, d.range?.endOffset])

/** `fmt` gives `expected` without a loss, a second pass keeps it, and the output has the same HTML and no `code`. */
function formats(source: string, expected: string, code: string): void {
  expect(formatWithDiagnostics(source)).toMatchObject({ source: expected, diagnostics: [] })
  expect(formatWithDiagnostics(expected).source).toBe(expected)
  expect(render(expected)).toBe(render(source))
  expect(lint(expected).map(d => d.code)).not.toContain(code)
}

describe('a finding on the opener of a block that an extension claims (C2-T-020, C2-W-138)', () => {
  const extensions = [...details().extensions, ...mermaid().extensions]
  it.each([
    [':::details!\n:::', '/children/0', 10],
    ['x\n\n> :::details!\n> a\n> :::', '/children/1/children/0', 15],
    ['```mermaid x\na\n```\n^ c', '/children/0', 11],
  ])('names the block of %j', (source, path, start) => {
    const entry = lint(source, { extensions }).find(d => d.code === 'fence-title-syntax')
    expect(entry).toMatchObject({ path, range: { startOffset: start } })
  })
})

describe('text of a cell that a continuation row joined (C2-W-140, C2-W-157)', () => {
  const row = '/children/0/children/0/children/0'
  it.each([
    ['|<x>|\n+x|', 'bare-html-tag', row, 1, 4, '| \\<x> |\n+ x |\n'],
    ['||<x>|\n+|x|', 'bare-html-tag', row, 2, 5, '| | \\<x> |\n+ | x |\n'],
    ['|**x**|\n+x|', 'markdown-strong-double-star', `${row}/children/0/children/0`, 1, 6, '| \\*\\*x** |\n+ x |\n'],
    ['|x|\n+**x**|', 'markdown-strong-double-star', `${row}/children/0/children/0`, 5, 10, '| x |\n+ \\*\\*x** |\n'],
    ['|x|\n+<x>|', 'bare-html-tag', row, 5, 8, '| x |\n+ \\<x> |\n'],
  ])('reports %j at its source and escapes it', (source, code, path, start, end, expected) => {
    expect(found(source)).toEqual([[code, path, start, end]])
    formats(source, expected, code)
  })

  it('escapes a reported tag beside a loss in the same table', () => {
    const { source } = formatWithDiagnostics('| <i> |\n+ z |\n^ cap\\ \r')
    expect(source).toBe('| \\<i> |\n+ z |\n^ cap\u00a0\n')
    expect(formatWithDiagnostics(source).source).toBe(source)
  })

  it('starts each fragment outside the quotes of the one before', () => {
    formats("| {\\' |\n+ \\<x> |", "| {\\' |\n+ \\<x> |\n", 'bare-html-tag')
  })

  it('reads the text beside an abbreviation behind a quoted value with backslashes', () => {
    const source = '*[A]: foo\n\n| {k="\\\\foo"} A**b** |\n+ x |'
    expect(found(source)).toContainEqual(['markdown-strong-double-star', '/children/1/children/0/children/0/children/0/children/0', 26, 31])
  })

  it('places an abbreviation behind a quoted value with backslashes', () => {
    const tree = parse('*[A]: foo\n\n{k="\\\\foo"} A b A')
    expect(tree.children[1]).toMatchObject({ children: [{ type: 'text' }, { pos: { startOffset: 23, endOffset: 24 } }, {}, { pos: { startOffset: 27 } }] })
  })

  it('keeps the source of the text around abbreviations, behind an escape too', () => {
    const source = '*[A]: foo\n\n|\\/ A **b** A|\n+A **c**|'
    expect(lint(source).filter(d => d.code === 'markdown-strong-double-star')
      .map(d => source.slice(d.range?.startOffset, d.range?.endOffset)))
      .toEqual(['**b**', '**c**'])
  })

  it.each([
    ['continuation rows', (size: number) => `|<i>|\n${'+a|\n'.repeat(size)}`],
    ['abbreviations', (size: number) => `*[A]: foo\n\n|${'A '.repeat(size)}|\n+a|\n`],
  ])('reads many %s without copying the pieces before them', (_, make) => {
    const best = (source: string) => Math.min(...Array.from({ length: 3 }, () => {
      const started = performance.now()
      parseWithLayout(source)
      return performance.now() - started
    }))
    // Eight times the input: linear work takes about 8 times as long, quadratic work 64 times.
    expect(best(make(16000))).toBeLessThan(30 * Math.max(best(make(2000)), 4))
  })

  it('reports no pair that only the joined text holds', () => {
    expect(found('|**x|\n+x**|').map(([code]) => code)).not.toContain('markdown-strong-double-star')
  })
})

describe('a no-break space before a CR that ends its line (C2-W-016, C2-W-022, C2-W-117)', () => {
  it.each([
    ['\\ \r', '\u00a0\n', '/children/0', 0],
    ['\\ \r\r\n', '\u00a0\n', '/children/0', 0],
    ['a\\ \t\r', 'a\u00a0\n', '/children/0', 1],
    ['- \\ \r', '- \u00a0\n', '/children/0/children/0/children/0', 0],
    ['= \\ \r', '= \u00a0\n', '/children/0', 0],
  ])('reports both nodes of %j', (source, expected, leaf, at) => {
    const losses = [
      { code: 'structure-unspellable', path: `${leaf}/children/${at}` },
      { code: 'field-unspellable', path: `${leaf}/children/${at + 1}/value` },
    ]
    for (const result of [formatWithDiagnostics(source), writeWithDiagnostics(parse(source))]) {
      expect(result).toMatchObject({ source: expected, diagnostics: losses })
      expect(result.diagnostics).toHaveLength(2)
    }
  })

  it('does the same before a soft break of a supplied tree', () => {
    const line = () => [{ type: 'non_breaking_space' }, { type: 'text', value: '\r' }] as const
    const { source, diagnostics } = writeWithDiagnostics(
      documentOf({ type: 'paragraph', children: [...line(), { type: 'soft_break' }, ...line()] }))
    expect(source).toBe('\u00a0\n\u00a0\n')
    expect(diagnostics.map(d => d.path)).toEqual(
      ['/children/0/children/0', '/children/0/children/1/value', '/children/0/children/3', '/children/0/children/4/value'])
  })

  it('reports no loss of the lines that follow', () => {
    const { source, diagnostics } = formatWithDiagnostics('\\ \r\r\nx\ny\nz')
    expect(source).toBe('\u00a0\nx\ny\nz\n')
    expect(diagnostics.map(d => d.path)).toEqual(['/children/0/children/0', '/children/0/children/1/value'])
  })

  it.each(['| \\ \r |\n', '\\ \r\\\nb\n', '\\ \r %% c\n'])('keeps the CR of %j, which ends no line', source => {
    expect(formatWithDiagnostics(source)).toMatchObject({ source, diagnostics: [] })
  })
})

describe('whitespace of a rule is space, tab and line break', () => {
  it.each(['\0', '\f', '\v', '\u2029', 'a'])('the value %j makes a snippet definition with an id (C2-B-236)', value => {
    expect(found(`{$v #i}: ${value}`)).toEqual([['snippet-definition-id', '/children/0', 0, 8]])
  })

  it.each([' ', '\t', '\r\n'])('%j is no value of a snippet definition', value => {
    expect(found(`{$v #i}: ${value}`).map(([code]) => code)).not.toContain('snippet-definition-id')
  })

  it.each([['\ufeff', 10, 13], ['\f', 10, 11], ['0\ufeff2', 10, 15]])('the version %j is a token (C2-W-139)', (value, start, end) => {
    expect(found(`---\ncarve:${value}\n---`)).toEqual([['carve-version-unsupported', '/children/0', start, end]])
  })

  it.each(['\ufeff', '\f', '\v', '\u00a0'])('a tag name before %j is no tag', space => {
    const source = `<a${space}>`
    expect(found(source)).toEqual([])
    expect(formatWithDiagnostics(source).source).toBe(source + '\n')
  })

  it.each(['||\n:\ufeffa', '||\n:\x85a', '||\n:\u00a0a', 'Table\ufeff:\n\n||', 'Table\x851:\n\n||'])('%j looks like no caption', source => {
    expect(found(source)).toEqual([])
  })

  it.each(['||\n: a', '||\n:\ta', 'Table 1:\n\n||'])('%j looks like a caption', source => {
    expect(found(source).map(([code]) => code)).toContain('caption-looking-paragraph')
  })

  it.each([
    ['/a\u2003', '\\/a\u2003\n', 'unclosed-inline-emphasis'],
    ['/a\v', '\\/a\v\n', 'unclosed-inline-emphasis'],
    ['x\u2003/a b', 'x\u2003/a b\n', 'unclosed-inline-emphasis'],
    ['x\v/a b', 'x\v/a b\n', 'unclosed-inline-emphasis'],
    [':::\u00a0', '\\:::\u00a0\n', 'block-marker-as-text'],
  ])('the writer escapes in %j what lint reports (C2-W-146)', (source, expected, code) => {
    expect(found(source).some(([entry]) => entry === code)).toBe(expected.startsWith('\\'))
    formats(source, expected, code)
  })
})
