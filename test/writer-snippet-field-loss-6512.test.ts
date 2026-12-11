import { describe, expect, it } from 'vitest'
import { type DocumentNode } from '../src/ast.ts'
import { parse } from '../src/api.ts'
import { writeWithDiagnostics } from '../src/write.ts'
import { firstStructureMismatch } from '../src/write-structure.ts'

function document(child: object): DocumentNode {
  return { astVersion: '3.0', type: 'document', children: [
    { type: 'snippet_definition', name: 'x', children: [child] },
    { type: 'snippet_use', name: 'x', mode: 'block' },
  ] } as unknown as DocumentNode
}

describe('C2-W-117: a snippet body loses an inline text field, not its definition', () => {
  it('attributes an appended inline to its parent slot', () => {
    const expected = parse('x\n').children[0]
    const actual = parse('x /y/\n').children[0]
    if (expected === undefined || actual === undefined) throw new Error('paragraph fixture missing')
    expect(firstStructureMismatch([expected], [actual])).toEqual({ node: expected, inserted: true })
  })

  for (const [field, value, suffix, lostField] of [
    ['lang', 'de', '{:de}', 'value'],
    ['dir', 'rtl', '', 'dir'],
    ['attrs', { classes: ['c'] }, '{.c}', 'value'],
  ] as const) {
    it(`reports ${field} at the text field`, () => {
      const written = writeWithDiagnostics(document({ type: 'text', value: 'Hello', [field]: value }))
      expect(written.source).toBe(`{$x}: Hello${suffix}\n\n{{ $x }}\n`)
      expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
        ['field-unspellable', `/children/0/children/0/${lostField}`],
      ])
    })
  }

  it('attributes the loss through a nested inline container', () => {
    const written = writeWithDiagnostics(document({ type: 'emphasis', children: [
      { type: 'text', value: 'Hello', lang: 'de' },
    ] }))
    expect(written.source).toBe('{$x}: /Hello{:de}/\n\n{{ $x }}\n')
    expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/0/children/0/value'],
    ])
  })

  it('does not attribute a partial text match to its value field', () => {
    const written = writeWithDiagnostics(document({ type: 'emphasis', children: [
      { type: 'text', value: '/{/[', dir: 'rtl' },
    ] }))
    expect(written.diagnostics.some(({ path }) => path?.endsWith('/value'))).toBe(false)
    expect(written.diagnostics.map(({ code }) => code)).toEqual(['structure-unspellable'])
  })

  it('does not compare an empty text node with the text after it', () => {
    const written = writeWithDiagnostics({ astVersion: '3.0', type: 'document', children: [
      { type: 'snippet_definition', name: 'x', children: [
        { type: 'text', value: '', dir: 'rtl' }, { type: 'text', value: 'z' },
      ] },
      { type: 'snippet_use', name: 'x', mode: 'block' },
    ] } as unknown as DocumentNode)
    expect(written.source).toBe('{$x}: z\n\n{{ $x }}\n')
    expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['structure-unspellable', '/children/0'],
    ])
  })

  for (const [kind, value, field, data, lost] of [
    ['strong', '.a*/].', 'dir', 'rtl', 'dir'],
    ['emphasis', 'a/]]', 'attrs', { classes: ['c'] }, 'value'],
  ] as const) {
    it(`keeps ${kind} around text with an unspellable ${field}`, () => {
      const written = writeWithDiagnostics(document({ type: kind, children: [
        { type: 'text', value, [field]: data },
      ] }))
      expect(parse(written.source).children[0]).toMatchObject({
        type: 'snippet_definition', children: [
          { type: kind, children: [{ type: 'text', value: lost === 'value' ? `${value}{.c}` : value }] },
        ],
      })
      expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
        ['field-unspellable', `/children/0/children/0/children/0/${lost}`],
      ])
    })
  }

  for (const [before, value, codes] of [
    ['/*/', '/', ['structure-unspellable']],
    ['/a|*:/', '/_/ :a', ['structure-unspellable', 'field-unspellable']],
  ] as const) {
    it(`reports a changed sibling structure before a text field loss (${before})`, () => {
      const written = writeWithDiagnostics({ astVersion: '3.0', type: 'document', children: [
        { type: 'snippet_definition', name: 'x', children: [
          { type: 'text', value: before },
          { type: 'strong', children: [{ type: 'text', value, lang: 'de' }] },
        ] },
        { type: 'snippet_use', name: 'x', mode: 'block' },
      ] } as unknown as DocumentNode)
      expect(written.diagnostics.map(({ code }) => code)).toEqual(codes)
    })
  }

  it('reports a changed sibling structure beside an unspellable direction', () => {
    const written = writeWithDiagnostics({ astVersion: '3.0', type: 'document', children: [
      { type: 'snippet_definition', name: 'x', children: [
        { type: 'text', value: '/*/' },
        { type: 'emphasis', children: [{ type: 'text', value: 'a/]]', dir: 'rtl' }] },
      ] },
      { type: 'snippet_use', name: 'x', mode: 'block' },
    ] } as unknown as DocumentNode)
    expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['structure-unspellable', '/children/0'],
      ['field-unspellable', '/children/0/children/1/children/0/dir'],
    ])
  })

  it('locates a changed sibling after an earlier surviving text field', () => {
    const written = writeWithDiagnostics({ astVersion: '3.0', type: 'document', children: [
      { type: 'snippet_definition', name: 'x', children: [
        { type: 'emphasis', children: [{ type: 'text', value: 'Hello', dir: 'rtl' }] },
        { type: 'text', value: '/*/' },
        { type: 'strong', children: [{ type: 'text', value: '/', lang: 'de' }] },
      ] },
      { type: 'snippet_use', name: 'x', mode: 'block' },
    ] } as unknown as DocumentNode)
    expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/0/children/0/dir'],
      ['structure-unspellable', '/children/0/children/2/children/0'],
    ])
  })
})
