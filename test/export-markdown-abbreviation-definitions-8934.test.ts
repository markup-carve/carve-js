import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { CarveExportError, toMarkdown } from '../src/export/index.ts'
import { withSnippetLimits } from '../src/harness-limits.ts'

const lost = (source: string): [string, string][] =>
  toMarkdown(parse(source)).diagnostics.map(({ code, path }) => [code, path ?? ''])

describe('Markdown export of abbreviation definitions (carve#8934)', () => {
  it('leaves out a definition whose expansion an abbr element carries, without a loss', () => {
    const tree = parse('*[CPU]: central processing unit\n\nCPU\n')
    expect(toMarkdown(tree, { strictLosses: true })).toEqual({
      output: '<abbr title="central processing unit">CPU</abbr>\n', diagnostics: [], suppressedDiagnostics: 0,
    })
  })

  it.each([
    ['a use before the definition', 'CPU\n\n*[CPU]: unit\n', '<abbr title="unit">CPU</abbr>\n'],
    ['a use in a footnote', 'a[^n]\n\n*[CPU]: unit\n\n[^n]: CPU\n', 'a[^n]\n\n[^n]: <abbr title="unit">CPU</abbr>\n'],
    ['a use in an inline footnote', '*[CPU]: unit\n\na^[CPU]\n', 'a[^1]\n\n[^1]: <abbr title="unit">CPU</abbr>\n'],
  ])('finds %s', (_name, source, output) => {
    expect(toMarkdown(parse(source), { strictLosses: true }).output).toBe(output)
  })

  it('reports a definition that is never used', () => {
    const tree = parse('Hello.\n\n*[CPU]: central processing unit\n')
    const result = toMarkdown(tree)
    expect(result.output).toBe('Hello.\n')
    expect(result.diagnostics).toEqual([{
      code: 'markdown-abbreviation-dropped', severity: 'warning', channel: 'render-loss', path: '/children/1',
      message: 'Dropped an abbreviation definition that nothing uses in Markdown', range: { startOffset: 8, endOffset: 39 },
    }])
    expect(() => toMarkdown(tree, { strictLosses: true })).toThrow(CarveExportError)
  })

  it('writes nothing for a document that holds only an unused definition', () => {
    expect(toMarkdown(parse('*[CPU]: unit\n')).output).toBe('')
    expect(lost('*[CPU]: unit\n')).toEqual([['markdown-abbreviation-dropped', '/children/0']])
  })

  it('keeps the losses in document order and reports only the unused definitions', () => {
    expect(lost('*[A]: one\n\n*[B]: two\n\n::: x\nA\n:::\n\n*[C]: three\n')).toEqual([
      ['markdown-abbreviation-dropped', '/children/1'], ['markdown-container-flattened', '/children/2'],
      ['markdown-abbreviation-dropped', '/children/3'],
    ])
  })

  it('reports the definition of a repeated key whose expansion no use carries', () => {
    const source = '*[A]: one\n*[A]: two\n\nA\n'
    const { output } = toMarkdown(parse(source))
    expect(output).toMatch(/^<abbr title="(?:one|two)">A<\/abbr>\n$/u)
    expect(lost(source)).toEqual([['markdown-abbreviation-dropped', output.includes('one') ? '/children/1' : '/children/0']])
  })

  it('reports a definition whose only use takes the expansion of the span around it', () => {
    const source = '*[A]: one\n\n[A]{abbr="other"}\n'
    expect(toMarkdown(parse(source)).output).toBe('<abbr title="other">A</abbr>\n')
    expect(lost(source)).toEqual([['markdown-abbreviation-dropped', '/children/0']])
  })

  it.each([
    ['CC-9716: the term', '*[A]: x\n\n[A]{abbr=x}\n', '<abbr title="x">A</abbr>\n'],
    ['the term in a mark', '[*A*]{abbr=x}\n\n*[A]: x\n', '<abbr title="x">**A**</abbr>\n'],
    ['the term in a link', '*[A]: x\n\n[[A](/u)]{abbr=x}\n', '<abbr title="x">[A](/u)</abbr>\n'],
    ['the term in an extension', '*[A]: x\n\n[:kbd[A]]{abbr=x}\n', '<abbr title="x">A</abbr>\n'],
  ])('takes a span with the same expansion around %s as a use (carve#9035)', (_name, source, output) => {
    expect(toMarkdown(parse(source), { strictLosses: true })).toEqual({ output, diagnostics: [], suppressedDiagnostics: 0 })
  })

  it.each([
    ['has another expansion', '[A]{abbr=y}', '<abbr title="y">A</abbr>\n'],
    ['holds more than the term', '[the A]{abbr=x}', '<abbr title="x">the A</abbr>\n'],
    ['holds the term twice', '[A A]{abbr=x}', '<abbr title="x">A A</abbr>\n'],
    ['holds the label of a missing reference too', '[[A][u]]{abbr=x}', '<abbr title="x">[A\\][u\\]</abbr>\n'],
    ['holds another term (CC-9614)', '[B]{abbr=x}', '<abbr title="x">B</abbr>\n'],
    ['holds the term in a footnote (CC-9717)', '[*^[A]*]{abbr=x}', '<abbr title="x">**[^1]**</abbr>\n\n[^1]: A\n'],
  ])('reports a definition where the span around the term %s (carve#9035)', (_name, text, output) => {
    const source = `*[A]: x\n\n${text}\n`
    const result = toMarkdown(parse(source))
    expect(result.output).toBe(output)
    expect(result.diagnostics).toEqual([{
      code: 'markdown-abbreviation-dropped', severity: 'warning', channel: 'render-loss', path: '/children/0',
      message: 'Dropped an abbreviation definition that nothing uses in Markdown', range: { startOffset: 0, endOffset: 7 },
    }])
  })

  it('reports a definition where the budget refused the expansion of the span around the term (carve#9035)', () => {
    const { output, diagnostics } = withSnippetLimits({ derivedTextBytes: 1 }, () => toMarkdown(parse('*[A]: long\n\n[A]{abbr=long}\n')))
    expect(output).toBe('A\n')
    expect(diagnostics.map(({ code }) => code)).toEqual(['markdown-abbreviation-dropped', 'derived-text-budget'])
  })

  it('reports a definition whose expansion the derived-text budget refused', () => {
    const { output, diagnostics } = withSnippetLimits({ derivedTextBytes: 1 }, () => toMarkdown(parse('A\n\n*[A]: expansion\n')))
    expect(output).toBe('A\n')
    expect(diagnostics.map(({ code }) => code)).toEqual(['derived-text-budget', 'markdown-abbreviation-dropped'])
  })

  it('keeps two lists apart that only the definition stood between', () => {
    expect(toMarkdown(parse('- A\n\n*[A]: one\n\n- b\n')).output).toBe('- <abbr title="one">A</abbr>\n\n* b\n')
  })
})

it('C2-T-084: a definition whose key and text join to the same string as a used one is still reported', () => {
  const tree = parse('A\n\n*[A]: one\n')
  const [paragraph, used] = tree.children
  if (paragraph === undefined || used?.type !== 'abbreviation_def') throw new Error()
  const first = { ...used, key: 'A', expansion: 'B\u0000C' }
  const second = { ...used, key: 'A\u0000B', expansion: 'C' }
  const { diagnostics } = toMarkdown({ ...tree, children: [paragraph, first, second] })
  expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([['markdown-abbreviation-dropped', '/children/2']])
})
