// carve#7849, ruling A: write and writeWithDiagnostics read a supplied sidecar as a reader does (C2-W-001, C2-L-058).
import { describe, expect, it } from 'vitest'
import * as api from '../public/index.ts'
import {
  CarveLayoutError, type DocumentNode, parse, parseWithLayout, type SourceLayout, write, writeDocument, writeWithDiagnostics,
} from '../public/index.ts'

type Entry = SourceLayout['nodes'][number]

function sidecar(source: string, nodes: readonly Record<string, unknown>[]): SourceLayout {
  return { version: 2, encoding: 'utf-8', source, lineEndings: source.includes('\n') ? 'lf' : 'none', bom: false,
    nodes: nodes as unknown as Entry[] }
}

function refusal(run: () => unknown): CarveLayoutError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(CarveLayoutError)
    return error as CarveLayoutError
  }
  throw new Error('the call was not refused')
}

function refusedBy(tree: DocumentNode, layout: SourceLayout): [string, string] {
  const error = refusal(() => write(tree, { layout }))
  const again = refusal(() => writeWithDiagnostics(tree, { layout }))
  const registry = refusal(() => writeDocument('carve', tree, { layout }))
  expect([again.path, again.reason]).toEqual([error.path, error.reason])
  expect([registry.path, registry.reason]).toEqual([error.path, error.reason])
  return [error.path, error.reason]
}

const TABLE = '| a |\n+ b |\n+ c |\n'
const FENCES: [string, string][] = [
  ['code_block', '```\nx\n```\n'], ['div', ':::\nx\n:::\n'], ['admonition', '::: note\nx\n:::\n'],
  ['block_quote', '::: >\nx\n:::\n'], ['line_block', '::: |\nx\n:::\n'], ['raw_block', '```=html\n<b>\n```\n'],
  ['comment', '%%%\nx\n%%%\n'],
]

describe('write reads a supplied sidecar (carve#7849)', () => {
  it('has no public validateLayout', () => {
    expect('validateLayout' in api).toBe(false)
  })

  it('accepts the sidecar of its own parse', () => {
    for (const source of ['a\n', TABLE, ...FENCES.map(([, text]) => text), '- a\n  - b\n']) {
      const parsed = parseWithLayout(source)
      expect(() => write(parsed.tree, { layout: parsed.layout }), source).not.toThrow()
    }
  })

  it('refuses a malformed record with the path and reason of data/errors.json, and writes nothing', () => {
    const tree = parse('a')
    expect(refusedBy(tree, 5 as never)).toEqual(['', 'invalid-record'])
    expect(refusedBy(tree, { ...sidecar('a', []), version: 1 } as never)).toEqual(['/version', 'unsupported-version'])
    expect(refusedBy(tree, { ...sidecar('a', []), extra: 1 } as never)).toEqual(['/extra', 'invalid-record'])
    expect(refusedBy(tree, sidecar('a', [{ path: '/children/0', startOffset: 0, endOffset: 2 }]))).toEqual(['/nodes/0/endOffset', 'invalid-range'])
    expect(refusedBy(tree, sidecar('a', [{ path: '/children/0', startOffset: 0, endOffset: 1, bare: 'yes' }])))
      .toEqual(['/nodes/0/bare', 'invalid-record'])
  })

  it('judges wrap order only on a table cell (C2-L-020)', () => {
    const parsed = parseWithLayout(TABLE)
    const cell = parsed.layout.nodes.find((entry) => (entry.wraps?.length ?? 0) === 2)!
    const unsorted = { ...cell, wraps: [...cell.wraps!].reverse() }
    const swap = (entry: Entry): Entry => entry.path === cell.path ? unsorted : entry
    expect(refusedBy(parsed.tree, { ...parsed.layout, nodes: parsed.layout.nodes.map(swap) }))
      .toEqual([`/nodes/${parsed.layout.nodes.indexOf(cell)}/wraps/1/line`, 'invalid-wraps'])
    const paragraph = parseWithLayout('a')
    const wraps = [{ line: 2, path: '/children/0/children/0', offset: 0 }, { line: 1, path: '/children/0/children/0', offset: 0 }]
    const onParagraph = sidecar('a', [{ path: '/children/0', startOffset: 0, endOffset: 1, wraps }])
    expect(write(paragraph.tree, { layout: onParagraph })).toBe('a\n')
    const onRow = parsed.layout.nodes.map((entry) => entry.path === cell.path.replace(/\/children\/\d+$/u, '')
      ? { ...entry, wraps } : entry)
    expect(write(parsed.tree, { layout: { ...parsed.layout, nodes: onRow } })).toBe(write(parsed.tree, { layout: parsed.layout }))
  })

  it('judges the opener and closer pair only on a node type that has them (C2-L-027)', () => {
    for (const [type, source] of FENCES) {
      const parsed = parseWithLayout(source)
      const index = parsed.layout.nodes.findIndex((entry) => entry.openerRaw !== undefined)
      expect(index, type).toBeGreaterThanOrEqual(0)
      const nodes = parsed.layout.nodes.map((entry, at) => {
        if (at !== index) return entry
        const { closerRaw: _closer, ...rest } = entry
        return rest
      })
      expect(refusedBy(parsed.tree, { ...parsed.layout, nodes }), type).toEqual([`/nodes/${index}`, 'unpaired-raw'])
    }
    const onParagraph = sidecar('a', [{ path: '/children/0', startOffset: 0, endOffset: 1, openerRaw: '```' }])
    expect(write(parse('a'), { layout: onParagraph })).toBe('a\n')
    const empty = sidecar('a', [{ path: '/children/0', startOffset: 0, endOffset: 1, openerRaw: '', closerRaw: '' }])
    expect(write(parse('a'), { layout: empty })).toBe('a\n')
    // A quote of `>` lines and a line or braced comment have no runs, so the pair is not judged there.
    const quote = parseWithLayout('> a\n')
    const lineQuote = { ...quote.layout, nodes: quote.layout.nodes.map((entry, at) => at === 0 ? { ...entry, openerRaw: '>>>' } : entry) }
    expect(write(quote.tree, { layout: lineQuote })).toBe('> a\n')
    const fenced = lineQuote.nodes.map((entry, at) => at === 0 ? { ...entry, fenced: true } : entry)
    expect(refusedBy(quote.tree, { ...lineQuote, nodes: fenced })).toEqual(['/nodes/0', 'unpaired-raw'])
    for (const source of ['%% x\n', '{% x %}\n']) {
      const parsed = parseWithLayout(source)
      const path = source.startsWith('{') ? '/children/0/children/0' : '/children/0'
      const nodes = [...parsed.layout.nodes.filter((entry) => entry.path !== path),
        { path, startOffset: 0, endOffset: 1, openerRaw: '%%%' }].sort((x, y) => x.path.length - y.path.length)
      expect(() => write(parsed.tree, { layout: { ...parsed.layout, nodes } }), source).not.toThrow()
    }
  })

  it('checks an entry that names no node only for its shape, order and range (C2-L-058)', () => {
    const tree = parse('a')
    for (const path of ['/children/3', '/children/0/children/0/value', '/children/0/x~1y', '/constructor']) {
      expect(write(tree, { layout: sidecar('a', [{ path, startOffset: 0, endOffset: 1, openerRaw: '```' }]) }), path).toBe('a\n')
      expect(refusedBy(tree, sidecar('a', [{ path, startOffset: 0, endOffset: 1, headerRows: -1 }])), path)
        .toEqual(['/nodes/0/headerRows', 'invalid-record'])
      expect(refusedBy(tree, sidecar('a', [{ path, startOffset: 0, endOffset: 2 }])), path).toEqual(['/nodes/0/endOffset', 'invalid-range'])
    }
    const twice = sidecar('a', [{ path: '/children/3', startOffset: 0, endOffset: 1 }, { path: '/children/3', startOffset: 0, endOffset: 1 }])
    expect(refusedBy(tree, twice)).toEqual(['/nodes/1/path', 'entry-order'])
  })

  it('resolves a nested entry below a parent entry and below one that is missing', () => {
    const parsed = parseWithLayout('> - ```\n>   x\n>   ```\n')
    const index = parsed.layout.nodes.findIndex((entry) => entry.openerRaw !== undefined)
    const fence = parsed.layout.nodes[index]!
    const { closerRaw: _closer, ...unpaired } = fence
    for (const nodes of [parsed.layout.nodes.map((entry) => entry === fence ? unpaired : entry), [unpaired]]) {
      const shifted = nodes.indexOf(unpaired)
      expect(refusedBy(parsed.tree, { ...parsed.layout, nodes })).toEqual([`/nodes/${shifted}`, 'unpaired-raw'])
    }
  })
})
