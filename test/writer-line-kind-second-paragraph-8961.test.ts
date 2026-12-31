import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse } from '../src/index.ts'
import { treesEqual } from '../src/ast-json.ts'

// C2-W-088, C2-W-166: a marker line of one paragraph gives no line kind to the paragraph behind the blank line.
describe('a paragraph behind one whose line opens a block in the bare text', () => {
  it.each([
    ['the ticket input', '[^a]: a\\---->\n- (*\n\n  -= {{ $v }} [a](javascript:a) +\n'],
    ['a footnote whose first paragraph keeps its source', '[^a]: a\\---->\n- b\n\n  -= x\n'],
    ['a footnote whose first paragraph takes the backslash', '[^a]: a\n  \\- b\n\n  -= x\n'],
    ['a list item', '- a\n  \\- b\n\n  -= x\n'],
    ['a description', ':: t\n: a\n  \\- b\n\n  -= x\n'],
    ['another line start', '[^a]: a\n  \\- b\n\n  +x\n'],
    ['two paragraphs behind it', '[^a]: a\n  \\- b\n\n  -= x\n\n  -= y\n'],
    ['text left behind the opened block', '[^a]: a\n  \\- h\n  b\n\n  -= x\n'],
    ['openers inside a pair of the first paragraph', '[^a]: *a\n{*\n- (*\n\n  -= x\n'],
  ])('keeps the paragraph bare in %s', (_name, source) => {
    expect(formatWithDiagnostics(source)).toMatchObject({ source, diagnostics: [] })
  })

  it('keeps the backslash of each line of the paragraph that opens a block', () => {
    const input = '[^a]: a\n  \\- b\n\n  \\- y\n  -= x\n'
    const { source, diagnostics } = formatWithDiagnostics(input)
    expect(source).toBe('[^a]: a\n  \\- b\n\n  \\- y\n  \\-= x\n')
    expect(diagnostics).toEqual([])
    expect(treesEqual(parse(source), parse(input))).toBe(true)
  })
})
