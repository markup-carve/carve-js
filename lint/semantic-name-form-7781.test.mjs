import { describe, expect, it } from 'vitest'
import { lint } from './lint.ts'
import { fix } from '../public/index.ts'

const names = ['abbr', 'time', 'kbd', 'samp', 'var', 'dfn']
const findings = (source, options = { upgrade: true }) => lint(source, options)
  .filter((entry) => entry.code === 'deprecated-semantic-name-form')

describe('carve#7781 former semantic name spelling', () => {
  it('reports the exact form and preserves attached attributes in the fix', () => {
    const source = 'Press :kbd[Tab] and :abbr[HTML]{title="x"}.\n'
    expect(findings(source).map((entry) => [entry.range.startOffset, entry.range.endOffset, entry.message])).toEqual([
      [6, 15, 'The 0.1 spelling :kbd[...] is an inline extension in 0.2 and renders as a span with the class ext-kbd. Write the span key: [...]{kbd}.'],
      [20, 31, 'The 0.1 spelling :abbr[...] is an inline extension in 0.2 and renders as a span with the class ext-abbr. Write the span key: [...]{abbr}.'],
    ])
    expect(fix(source, { upgrade: true }).output).toBe('Press [Tab]{kbd} and [HTML]{abbr}{title="x"}.\n')
  })

  it('keeps semantic-key attribute names as ordinary attached attributes', () => {
    for (const [source, expected] of [
      [':kbd[x]{abbr}\n', '[x]{kbd}{ABBR}\n'],
      [':kbd[x]{kbd="v"}\n', '[x]{kbd}{KBD="v"}\n'],
      [':kbd[x]{.foo}{abbr title="z"}\n', '[x]{kbd}{.foo}{ABBR title="z"}\n'],
      [':kbd[x]{title="abbr"}\n', '[x]{kbd}{title="abbr"}\n'],
      [':kbd[x]{ABBR}\n', '[x]{kbd}{ABBR}\n'],
    ]) expect(fix(source, { upgrade: true }).output, source).toBe(expected)
  })

  it('keeps a long chain of attached semantic-key attributes in order', () => {
    const source = `:kbd[x]${'{abbr}'.repeat(512)}\n`
    const expected = `[x]{kbd}${'{ABBR}'.repeat(512)}\n`
    expect(fix(source, { upgrade: true }).output).toBe(expected)
  })

  it('keeps a literal empty attribute boundary before later span keys', () => {
    for (const [source, expected] of [
      [':kbd[x]{}\n', '[x]{kbd}\\{}\n'],
      [':kbd[x]{}{abbr}\n', '[x]{kbd}\\{}\\{abbr}\n'],
      [':kbd[x]{.foo}{}{q}\n', '[x]{kbd}{.foo}\\{}\\{q}\n'],
      [':kbd[x]{abbr}{}{time}\n', '[x]{kbd}{ABBR}\\{}\\{time}\n'],
      [':kbd[x]{}{abbr}{q}\n', '[x]{kbd}\\{}\\{abbr}\\{q}\n'],
    ]) expect(fix(source, { upgrade: true }).output).toBe(expected)
  })

  it('keeps a semantic key after a whitespace-only attribute block', () => {
    expect(fix(':kbd[x]{  }{abbr}\n', { upgrade: true }).output).toBe('[x]{kbd}{  }{ABBR}\n')
    expect(fix(':kbd[x]{ }{q}\n', { upgrade: true }).output).toBe('[x]{kbd}{ }{Q}\n')
    expect(fix(':kbd[x]{ }{}{abbr}\n', { upgrade: true }).output).toBe('[x]{kbd}{ }\\{}\\{abbr}\n')
  })

  it('stays off for 0.2 and excludes citations, upper-case names and span keys', () => {
    expect(findings(':kbd[x]\n', {})).toEqual([])
    expect(findings(':cite[x] :Kbd[x] [x]{kbd}\n')).toEqual([])
    expect(findings('---\ncarve: 0.1\n---\n:kbd[x]\n')).toHaveLength(1)
  })

  it('uses the parsed closing bracket after code and nested links', () => {
    for (const body of ['`x]y`', '`[x`', 'one [two](url)', '[x]']) {
      const source = `:kbd[${body}]{title="a"}\n`
      expect(findings(source)[0]?.range.endOffset, source).toBe(Buffer.byteLength(`:kbd[${body}]`))
      expect(fix(source, { upgrade: true }).output, source).toBe(`[${body}]{kbd}{title="a"}\n`)
    }
  })

  it('escapes a leading caret so the fixed span is not a footnote reference', () => {
    expect(findings(':kbd[^x]\n')).toHaveLength(1)
    expect(fix(':kbd[^x]\n', { upgrade: true }).output).toBe('[\\^x]{kbd}\n')
  })

  it('leaves a leading inline footnote untouched when the span form cannot carry it', () => {
    for (const source of [':kbd[^[x]]\n', ':kbd[^[x] :abbr[y]]\n']) {
      expect(findings(source)).not.toEqual([])
      expect(fix(source, { upgrade: true }).output).toBe(source)
    }
  })

  it('fixes independent forms beside a withheld footnote or unresolved reference', () => {
    expect(fix(':kbd[x] :kbd[^[n]]\n', { upgrade: true }).output)
      .toBe('[x]{kbd} :kbd[^[n]]\n')
    expect(fix('[:kbd[x]][z] :abbr[y]\n', { upgrade: true }).output)
      .toBe('[:kbd[x]][z] [y]{abbr}\n')
    expect(fix(':kbd[hi :abbr[^[n]]] :samp[z]\n', { upgrade: true }).output)
      .toBe(':kbd[hi :abbr[^[n]]] [z]{samp}\n')
  })

  it('does not turn a literal unresolved reference into a semantic span', () => {
    for (const source of ['[:kbd[x]][z]\n', '[a :kbd[x]][z]\n', '[:kbd[x]][]\n']) {
      expect(fix(source, { upgrade: true }).output).toBe(source)
    }
    expect(fix('[:kbd[x]][z]\n\n[z]: /u\n', { upgrade: true }).output)
      .toBe('[[x]{kbd}][z]\n\n[z]: /u\n')
  })

  it('preserves a bare caret before a form without double escaping an escaped caret', () => {
    expect(fix('^:kbd[x]\n', { upgrade: true }).output).toBe('\\^[x]{kbd}\n')
    expect(fix('\\^:kbd[x]\n', { upgrade: true }).output).toBe('\\^[x]{kbd}\n')
    expect(fix('x^:kbd[x]\n', { upgrade: true }).output).toBe('x\\^[x]{kbd}\n')
  })

  it('fixes nested forms together beyond the fix pass limit', () => {
    const depth = 11
    const source = `${':kbd['.repeat(depth)}x${']'.repeat(depth)}\n`
    const expected = `${'['.repeat(depth)}x${']{kbd}'.repeat(depth)}\n`
    expect(findings(source)).toHaveLength(depth)
    expect(fix(source, { upgrade: true }).output).toBe(expected)
  })

  it('keeps literal brackets next to a nested semantic form', () => {
    expect(fix(':kbd[[x]:abbr[y]]\n', { upgrade: true }).output).toBe('[\\[x\\][y]{abbr}]{kbd}\n')
    expect(fix(':kbd[foo[x]:abbr[y]]\n', { upgrade: true }).output).toBe('[foo\\[x\\][y]{abbr}]{kbd}\n')
  })

  it('covers 1,008 name, content, container and sibling variants', () => {
    const content = ['x', 'two words', 'é', '*x*', 'a_b', 'Tab', 'x-y']
    const prefixes = ['', 'before ', '> ', '- ']
    const suffixes = ['', '.', '{title="a"}', ' after', ' :cite[key]', '{.class}']
    let checked = 0
    for (const name of names) for (const body of content) for (const prefix of prefixes) for (const suffix of suffixes) {
      const source = `${prefix}:${name}[${body}]${suffix}\n`
      const found = findings(source)
      expect(found, source).toHaveLength(1)
      expect(found[0].range.endOffset - found[0].range.startOffset, source).toBe(Buffer.byteLength(`:${name}[${body}]`))
      const output = fix(source, { upgrade: true }).output
      expect(output, source).toBe(`${prefix}[${body}]{${name}}${suffix}\n`)
      checked++
    }
    expect(checked).toBe(1008)
  })
})

describe('a label in front of a former semantic name', () => {
  it.each([
    ['a:kbd[b]:kbd[c]\n', 'a:kbd\\[b\\][c]{kbd}\n'],
    ['[q]:kbd[c]\n', '\\[q\\][c]{kbd}\n'],
    ['*[a] [q]:kbd[c]*\n', '*[a] \\[q\\][c]{kbd}*\n'],
    ['q]:kbd[c]\n', 'q][c]{kbd}\n'],
    ['\\[q]:kbd[c]\n', '\\[q][c]{kbd}\n'],
  ])('fixes %j', (source, expected) => { expect(fix(source, { upgrade: true }).output).toBe(expected) })
})
