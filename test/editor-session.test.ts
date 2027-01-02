import { describe, expect, it } from 'vitest'
import { readClauseCases } from '../scripts/clause-cases.ts'
import { createEditorSession, EditorChangeError, parse } from '../public/index.ts'

const cases = readClauseCases<{ id: string, input?: string }>()
  .filter((entry) => entry.input !== undefined && entry.input.length <= 80).slice(0, 60)

describe('editor session', () => {
  it('applies previous-snapshot UTF-16 changes atomically', () => {
    const session = createEditorSession('one two')
    const update = session.update([{ from: 0, to: 3, insert: '1' }, { from: 4, to: 7, insert: '2' }])
    expect(update.source).toBe('1 2')
    expect(update.tree).toEqual(parse('1 2'))
    expect(update.revision).toBe(1)
    expect(update.changedPaths).toContain('/children/0')
  })

  it('rejects overlapping edits and split surrogate pairs without changing the snapshot', () => {
    const session = createEditorSession('a😀b')
    expect(() => session.update([{ from: 2, to: 2, insert: 'x' }])).toThrow(EditorChangeError)
    expect(() => session.update([{ from: 0, to: 2, insert: '' }, { from: 1, to: 1, insert: '' }])).toThrow(EditorChangeError)
    expect(session.snapshot()).toMatchObject({ revision: 0, source: 'a😀b' })
  })

  it('reuses untouched paragraphs and shifts UTF-8 positions after a Unicode edit', () => {
    const session = createEditorSession('één\n\nMitte\n\n終わり\n')
    const before = session.snapshot()
    const update = session.update([{ from: 5, to: 10, insert: '日本語' }])
    expect(update.tree).toEqual(parse(update.source))
    expect(update.reusedPreviousTree).toBe(true)
    expect(update.parsedSourceBytes).toBeLessThan(update.tree.srcByteLength!)
    expect(update.tree.children[0]).toBe(before.tree.children[0])
  })

  it('keeps the host ids of unchanged nodes after a length-changing edit', () => {
    const source = 'first\n\ntext\n\nlast'
    const prior = structuredClone(createEditorSession(source).snapshot().tree)
    const [first, , last] = prior.children
    if (first?.type !== 'paragraph' || last?.type !== 'paragraph') throw new Error('expected paragraphs')
    first.id = 'first'
    first.children[0]!.id = 'first-text'
    last.id = 'last'
    const session = createEditorSession(source, {}, prior)
    const update = session.update([{ from: 7, to: 11, insert: 'edited' }])
    const [after0, , after2] = update.tree.children
    expect(after0?.id).toBe('first')
    expect(after0?.type === 'paragraph' ? after0.children[0]?.id : undefined).toBe('first-text')
    expect(after2?.id).toBe('last')
    expect(update.changedPaths).toContain('/children/1')
  })

  it('exposes no identity sidecar; node identity is the core id field (C2-A-224)', () => {
    const session = createEditorSession('first')
    expect('identity' in session.snapshot()).toBe(false)
    expect('identity' in session.update([{ from: 0, to: 0, insert: 'a' }])).toBe(false)
  })

  it('keeps the tree, IDs, and changed paths unchanged for a no-op replacement', () => {
    const session = createEditorSession('first\n\nsecond')
    const before = session.snapshot()
    const update = session.update([{ from: 1, to: 2, insert: 'i' }])
    expect(update.tree).toBe(before.tree)
    expect(update.changedPaths).toEqual([])
    expect(update.parsedSourceBytes).toBe(0)
    expect(update.revision).toBe(1)
  })

  it('falls back for structural edits', () => {
    for (const insert of ['# Heading', '[ref]: /url', 'first\n\nsecond', '1. item']) {
      const session = createEditorSession('before\n\ntext\n\nafter')
      const update = session.update([{ from: 8, to: 12, insert }])
      expect(update.tree).toEqual(parse(update.source))
      expect(update.reusedPreviousTree).toBe(false)
    }
  })

  it('matches fresh parses after repeated local edits', () => {
    const session = createEditorSession('first\n\ntext\n\nlast')
    for (let index = 0; index < 100; index++) {
      const old = session.snapshot().source
      const end = old.indexOf('\n', 7)
      const update = session.update([{ from: 7, to: end, insert: `paragraph ${index} é` }])
      expect(update.tree).toEqual(parse(update.source))
      expect(update.reusedPreviousTree).toBe(true)
      expect(update.parsedSourceBytes).toBeLessThan(update.tree.srcByteLength!)
    }
  })

  it('matches a fresh 0.2 parse after single-character edits throughout clause cases', () => {
    let edits = 0
    for (const entry of cases) {
      const source = entry.input!
      for (let at = 0; at <= source.length; at++) {
        const session = createEditorSession(source)
        expect(session.update([{ from: at, to: at, insert: 'x' }]).tree, entry.id).toEqual(parse(source.slice(0, at) + 'x' + source.slice(at)))
        edits++
      }
      for (let at = 0; at < source.length; at++) {
        const session = createEditorSession(source)
        expect(session.update([{ from: at, to: at + 1, insert: '' }]).tree, entry.id).toEqual(parse(source.slice(0, at) + source.slice(at + 1)))
        edits++
      }
    }
    expect(edits).toBeGreaterThan(1000)
  })
})

it('maps no node of an included file onto the source', () => {
  const source = '{{ chapter.crv }}\n\nEnd'
  const snapshot = createEditorSession(source, { includes: () => ({ id: 'chapter.crv', text: '= Café' }) }).snapshot()
  expect(snapshot.nodes.filter((node) => node.path !== '').map((node) => [node.type, source.slice(node.start, node.end)]))
    .toEqual([['include', '{{ chapter.crv }}'], ['paragraph', 'End'], ['text', 'End']])
})
