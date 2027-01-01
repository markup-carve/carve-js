import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const A = '<abbr title="x">A</abbr>'
const DROPPED = { code: 'markdown-abbreviation-dropped', severity: 'warning', channel: 'render-loss',
  range: { startOffset: 0, endOffset: 7 } }

// The shared cases of C2-T-084 that the pinned specification does not hold yet.
describe('shared cases of the Markdown export (C2-T-084, carve#9034, carve#9035)', () => {
  it.each<[string, string, string, object[]]>([
    ['CC-9713', '*[A]: x\n\n***\n\nk: A\n\n***\n', `***\n\nk: ${A}\n\n---\n`, []],
    ['CC-9714', '*[A]: x\n\n+++\nk = A\n+++\n', `\\+++\nk = ${A}\n+++\n`, []],
    ['CC-9715', '*[A]: x\n\n***\n\nA\n\n***\n', `---\n\n${A}\n\n---\n`, []],
    ['CC-9716', '*[A]: x\n\n[A]{abbr=x}\n', `${A}\n`, []],
    ['CC-9717', '*[A]: x\n\n[*^[A]*]{abbr=x}\n', '<abbr title="x">**[^1]**</abbr>\n\n[^1]: A\n', [DROPPED]],
  ])('%s', (_id, input, output, diagnostics) => {
    const result = toMarkdown(parse(input))
    expect(result.output).toBe(output)
    expect(result.diagnostics.map(({ code, severity, channel, range }) => ({ code, severity, channel, range }))).toEqual(diagnostics)
  })
})
