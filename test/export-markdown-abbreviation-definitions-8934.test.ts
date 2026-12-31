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
