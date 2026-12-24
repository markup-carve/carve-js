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

  for (const [field, value] of [
    ['lang', 'de'],
    ['dir', 'rtl'],
    ['attrs', { classes: ['c'] }],
  ] as const) {
    it(`reports ${field} at the text field`, () => {
      const written = writeWithDiagnostics(document({ type: 'text', value: 'Hello', [field]: value }))
      expect(written.source).toBe('{$x}: Hello\n\n{{ $x }}\n')
      expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
        ['field-unspellable', `/children/0/children/0/${field}`],
      ])
    })
  }

  it('attributes the loss through a nested inline container', () => {
    const written = writeWithDiagnostics(document({ type: 'emphasis', children: [
      { type: 'text', value: 'Hello', lang: 'de' },
    ] }))
    expect(written.source).toBe('{$x}: /Hello/\n\n{{ $x }}\n')
    expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/0/children/0/lang'],
    ])
  })

  it('reports only the direction of a text whose value reads back', () => {
    const written = writeWithDiagnostics(document({ type: 'emphasis', children: [
      { type: 'text', value: '/{/[', dir: 'rtl' },
    ] }))
    expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/0/children/0/dir'],
    ])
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
      ['field-unspellable', '/children/0/children/0/dir'],
    ])
  })

  for (const [kind, value, field, data] of [
    ['strong', '.a*/].', 'dir', 'rtl'],
    ['emphasis', 'a/]]', 'attrs', { classes: ['c'] }],
  ] as const) {
    it(`keeps ${kind} around text with an unspellable ${field}`, () => {
      const written = writeWithDiagnostics(document({ type: kind, children: [
        { type: 'text', value, [field]: data },
      ] }))
      expect(parse(written.source).children[0]).toMatchObject({
        type: 'snippet_definition', children: [
          { type: kind, children: [{ type: 'text', value }] },
        ],
      })
      expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
        ['field-unspellable', `/children/0/children/0/children/0/${field}`],
      ])
    })
  }

  for (const [before, value] of [
    ['/*/', '/'],
    ['/a|*:/', '/_/ :a'],
  ] as const) {
    it(`reports only the language of a text behind a sibling (${before})`, () => {
      const written = writeWithDiagnostics({ astVersion: '3.0', type: 'document', children: [
        { type: 'snippet_definition', name: 'x', children: [
          { type: 'text', value: before },
          { type: 'strong', children: [{ type: 'text', value, lang: 'de' }] },
        ] },
        { type: 'snippet_use', name: 'x', mode: 'block' },
      ] } as unknown as DocumentNode)
      expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
        ['field-unspellable', '/children/0/children/1/children/0/lang'],
      ])
    })
  }

  it('reports only the direction of a text beside a sibling', () => {
    const written = writeWithDiagnostics({ astVersion: '3.0', type: 'document', children: [
      { type: 'snippet_definition', name: 'x', children: [
        { type: 'text', value: '/*/' },
        { type: 'emphasis', children: [{ type: 'text', value: 'a/]]', dir: 'rtl' }] },
      ] },
      { type: 'snippet_use', name: 'x', mode: 'block' },
    ] } as unknown as DocumentNode)
    expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/1/children/0/dir'],
    ])
  })

  it('reports each text at its own field', () => {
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
      ['field-unspellable', '/children/0/children/2/children/0/lang'],
    ])
  })
})

describe('C2-W-124: a snippet definition that reads back as a paragraph stands for its value (carve-js#6805)', () => {
  it.each([
    ['{$v}: \r', [['structure-unspellable', '/children/0']]],
    ['p\n\n{$v}: \t\r', [['structure-unspellable', '/children/1']]],
    ['{$v}: a\r', [['field-unspellable', '/children/0/children/0/value']]],
  ])('reports %j once', (source, losses) => {
    const { diagnostics } = writeWithDiagnostics(parse(source))
    expect(diagnostics.map(({ code, path }) => [code, path])).toEqual(losses)
  })

  it('keeps the field loss of a definition that reads back with its break as a space (C2-W-159)', () => {
    const tree = { astVersion: '3.0', type: 'document', children: [{ type: 'snippet_definition', name: 'x', children: [
      { type: 'text', value: 'x' }, { type: 'soft_break' }, { type: 'text', value: 'abc\r' },
    ] }] } as unknown as DocumentNode
    expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path)).toContain('/children/0/children/2/value')
  })
})
