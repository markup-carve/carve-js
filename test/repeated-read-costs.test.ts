// Work that one read of the document already did: a second parse, a second walk of the tree, a second scan of a path.
import { describe, expect, it, vi } from 'vitest'
import { ancestorPaths, ancestorTypes } from '../lint/block-path.ts'
import * as ast from '../src/ast.ts'
import * as blocks from '../src/ast-blocks.ts'
import { formatWithDiagnostics, parse, parseWithDiagnostics } from '../src/index.ts'

vi.mock('../src/ast-blocks.ts', async (original) => {
  const actual = await original<typeof blocks>()
  return { ...actual, buildSource: vi.fn(actual.buildSource) }
})
vi.mock('../src/ast.ts', async (original) => {
  const actual = await original<typeof ast>()
  return { ...actual, forEachSlot: vi.fn(actual.forEachSlot) }
})

function positionedParses(source: string): { sources: string[], written: string } {
  const spy = vi.mocked(blocks.buildSource)
  spy.mockClear()
  const written = formatWithDiagnostics(source).source
  return { sources: spy.mock.calls.filter(([, positions]) => positions).map(([src]) => src), written }
}

describe('C2-W-107: the lint escapes of a joined cell take the source pieces of the round before', () => {
  it.each([
    ['a joined cell', 'x\n\n| *a |\n+ b* <i> |\n', 'x\n\n| *a |\n+ b* \\<i> |\n'],
    ['a line that is no continuation row', '| *a* | <i>\n\n+ x | y\n', '\\| *a* | \\<i>\n\n+ x | y\n'],
  ])('parses no source twice for %s', (_name, source, expected) => {
    const { sources, written } = positionedParses(source)
    expect(written).toBe(expected)
    expect(new Set(sources).size).toBe(sources.length)
  })
})

describe('C2-L-011: ordering two nodes with one id leaves the rest of the tree alone', () => {
  function visits(source: string): number {
    const spy = vi.mocked(ast.forEachSlot)
    spy.mockClear()
    parse(source)
    return spy.mock.calls.length
  }

  const rest = 'x *y* z\n\n'.repeat(500)

  it.each([
    ['in blocks', (id: string) => `[a]{#a}\n\n${rest}> [b]{#${id}}\n`],
    ['in one container', (id: string) => `::: x\n[a]{#a}\n\n${rest}[b]{#${id}}\n:::\n`],
    ['in a long unused definition', (id: string) => `[a]{#a}\n\n[^n]: [b]{#${id}}\n\n${rest.replaceAll('x *', '  x *')}`],
    ['beside a long definition without an id', (id: string) => `[a]{#a}\n\n[^n]: z\n\n${rest.replaceAll('x *', '  x *')}[b]{#${id}}\n`],
    ['in a note and an unused definition', (id: string) => `^[[a]{#a}]\n\n${rest}[^n]: [b]{#${id}}\n`],
  ])('visits a few nodes more than a parse without a shared id: %s', (_name, source) => {
    expect(parseWithDiagnostics(source('a')).diagnostics.map((entry) => entry.code)).toContain('duplicate-id')
    expect(visits(source('a')) - visits(source('b'))).toBeLessThan(20)
  })

  it('orders the notes of a note where their references stand', () => {
    const source = '[a]{#a}^[[b]{#b}^[[c]{#c}] [d]{#c}] [e]{#b}\n\n[^n]: [f]{#a}\n\n[^m]: [g]{#a}\n\nx[^m]\n'
    const ids = parseWithDiagnostics(source).diagnostics.filter((entry) => entry.code === 'duplicate-id')
    const reported = ids.map((entry) => source[(entry.range?.startOffset ?? 0) - 3])
    expect(reported).toEqual(['d', 'e', 'f', 'g'])
  })
})

describe('ancestors of a block path', () => {
  const root = '/children/0/children/1/slots/body/2/children/3'

  it('scans the path of a parent once for all its children', () => {
    const types = new Map<string, ast.Node['type']>([['', 'document'], ['/children/0', 'block_quote']])
    const spy = vi.spyOn(String.prototype, 'lastIndexOf')
    try {
      for (let at = 0; at < 100; at++) ancestorTypes(`${root}/children/${at}`, types)
      expect(spy.mock.calls.length).toBeLessThan(250)
    } finally {
      spy.mockRestore()
    }
  })

  it('gives each caller a list of its own', () => {
    const types = new Map<string, ast.Node['type']>()
    const expected = [root, '/children/0/children/1/slots/body/2', '/children/0/children/1', '/children/0', '']
    ancestorPaths(`${root}/children/0`, types).push('changed')
    expect(ancestorPaths(`${root}/children/1`, types)).toEqual(expected)
    expect(ancestorPaths('', types)).toEqual([''])
  })
})
