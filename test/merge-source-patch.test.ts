import { describe, expect, it } from 'vitest'
import { format, parse, parseWithLayout, treesEqual, write } from '../src/index.ts'
import { mergeTree } from '../src/tree-merge.ts'
import { applySourcePatch, createSourcePatch, formatSourcePatch, CarveSourcePatchError,
  type SourcePatch, type SourceSnapshot } from '../src/source-patch.ts'
import { sourceFingerprint } from '../src/tree-patch.ts'

function snapshot(source: string): SourceSnapshot {
  const parsed = parseWithLayout(source)
  return { source, tree: parsed.tree, layout: parsed.layout }
}

function changed(source: string, changes: readonly [number, string][]): ReturnType<typeof createSourcePatch> {
  const original = snapshot(source)
  const target = structuredClone(original.tree)
  for (const [at, text] of changes) {
    const paragraph = target.children[at]
    if (paragraph?.type !== 'paragraph' || paragraph.children[0]?.type !== 'text') throw new Error('test shape')
    paragraph.children[0].value = text
  }
  return createSourcePatch(original, target)
}

function patch(source: string, edits: SourcePatch['edits']): SourcePatch {
  return { version: 2, sourceFingerprint: sourceFingerprint(source), sourceBytes: new TextEncoder().encode(source).length,
    targetTreeFingerprint: sourceFingerprint('target'), edits }
}

describe('C2-T-063 to C2-T-064 tree merge', () => {
  it('combines one-sided, equal and independent edits without stale positions', () => {
    const samples = [
      ['a\n', 'a\n', 'a\n', 'a\n'],
      ['a\n', 'b\n', 'a\n', 'b\n'],
      ['a\n', 'b\n', 'b\n', 'b\n'],
      ['a\n', 'a\n\nb\n', 'a\n\nc\n', 'a\n\nb\n\nc\n'],
      ['a\n', 'a\n\nb\n', 'a\n\nb\n', 'a\n\nb\n'],
      ['# Old\n\nSee [docs](/a).\n', '# New\n\nSee [docs](/a).\n',
        '# Old\n\nSee [docs](/b).\n', '# New\n\nSee [docs](/b).\n'],
    ] as const
    for (const [base, ours, theirs, expected] of samples) {
      const result = mergeTree(parse(base), parse(ours), parse(theirs))
      expect(result.status, base).toBe('merged')
      if (result.tree === null) continue
      expect(treesEqual(result.tree, parse(expected)), base).toBe(true)
      expect(JSON.stringify(result.tree), base).not.toContain('"pos"')
    }
  })

  it('preserves opaque extension fields that share core node names', () => {
    const base = parse('a\n')
    base.extensions = [{ name: 'example.payload', version: '1', required: false, slots: [] }]
    base.children[0]!.data = { 'example.payload': { type: 'widget', pos: 'authored' } }
    const result = mergeTree(base, structuredClone(base), structuredClone(base))
    expect(result.status).toBe('merged')
    if (result.tree !== null) expect(result.tree.children[0]?.data?.['example.payload'])
      .toEqual({ type: 'widget', pos: 'authored' })
  })

  it('combines independent additions to an optional extension-data object', () => {
    const base = parse('a\n')
    base.extensions = [
      { name: 'example.ours', version: '1', required: false, slots: [] },
      { name: 'example.theirs', version: '1', required: false, slots: [] },
    ]
    const ours = structuredClone(base)
    const theirs = structuredClone(base)
    ours.children[0]!.data = { 'example.ours': { value: 'o' } }
    theirs.children[0]!.data = { 'example.theirs': { value: 't' } }
    const result = mergeTree(base, ours, theirs)
    expect(result.status).toBe('merged')
    if (result.tree !== null) expect(result.tree.children[0]?.data).toEqual({
      'example.ours': { value: 'o' }, 'example.theirs': { value: 't' },
    })
  })

  it('preserves an authored __proto__ key in opaque extension data', () => {
    const base = parse('a\n')
    base.extensions = [{ name: 'example.payload', version: '1', required: false, slots: [] }]
    base.children[0]!.data = { 'example.payload': {} }
    const ours = structuredClone(base)
    const theirs = structuredClone(base)
    const authored = Object.defineProperty({}, '__proto__', { value: { x: 1 }, enumerable: true })
    ours.children[0]!.data = { 'example.payload': authored }
    theirs.children[0]!.data = { 'example.payload': { y: 2 } }
    const result = mergeTree(base, ours, theirs)
    expect(result.status).toBe('merged')
    if (result.tree === null) return
    const payload = result.tree.children[0]?.data?.['example.payload']
    if (payload === null || typeof payload !== 'object') throw new Error('test shape')
    expect(Object.hasOwn(payload, '__proto__')).toBe(true)
    expect(Object.getOwnPropertyDescriptor(payload, '__proto__')?.value).toEqual({ x: 1 })
    expect(payload).toHaveProperty('y', 2)
  })

  it('coalesces equal adjacent text runs before merging', () => {
    const base = parse('abc\n')
    const ours = structuredClone(base)
    const theirs = structuredClone(base)
    const left = ours.children[0]
    const right = theirs.children[0]
    if (left?.type !== 'paragraph' || right?.type !== 'paragraph') throw new Error('test shape')
    left.children = [{ type: 'text', value: 'a' }, { type: 'text', value: 'bc' }]
    right.children = [{ type: 'text', value: 'ab' }, { type: 'text', value: 'c' }]
    const result = mergeTree(base, ours, theirs)
    expect(result.status).toBe('merged')
    if (result.tree !== null) expect(write(result.tree)).toBe('abc\n')
  })

  it('combines a removed soft break with an edit to the following text', () => {
    for (const [base, ours, theirs, expected] of [
      ['a\nb\n', 'ab\n', 'a\nB\n', 'aB\n'],
      ['a\nb\nc\n', 'abc\n', 'a\nb\nC\n', 'abC\n'],
      ['a\\\nb\n', 'ab\n', 'a\\\nB\n', 'aB\n'],
    ] as const) {
      const result = mergeTree(parse(base), parse(ours), parse(theirs))
      expect(result.status).toBe('merged')
      if (result.tree !== null) expect(write(result.tree)).toBe(expected)
    }
  })

  it('reports both-changed and delete-edit at base pointers', () => {
    const changedHeading = mergeTree(parse('# Base\n'), parse('# Ours\n'), parse('# Theirs\n'))
    expect(changedHeading).toMatchObject({ status: 'conflicted', tree: null,
      conflicts: [{ path: '/children/0/children/0/value', reason: 'both-changed' }] })
    const deleted = mergeTree(parse('a\n\nb\n'), parse('a\n'), parse('a\n\nb edited\n'))
    expect(deleted).toMatchObject({ status: 'conflicted', tree: null,
      conflicts: [{ path: '/children/1', reason: 'delete-edit' }] })
  })

  it('preserves host identity across a one-sided move and another edit', () => {
    const base = parse('a\n\nb\n')
    base.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    base.children.forEach((node, at) => { node.data = { 'carve.identity': { id: `p${at}` } } })
    const ours = structuredClone(base)
    ours.children.reverse()
    const theirs = structuredClone(base)
    const paragraph = theirs.children[1]
    if (paragraph?.type !== 'paragraph' || paragraph.children[0]?.type !== 'text') throw new Error('test shape')
    paragraph.children[0].value = 'b changed'
    const result = mergeTree(base, ours, theirs)
    expect(result.status).toBe('merged')
    if (result.tree === null) return
    expect(write(result.tree)).toBe('b changed\n\na\n')
    expect(result.tree.children[0]?.data?.['carve.identity']).toEqual({ id: 'p1' })
  })

  it('refuses an insertion whose end anchor another side moves away (carve-php#6788 ruling)', () => {
    const base = parse('a\n\nb\n')
    base.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    base.children.forEach((node, at) => { node.data = { 'carve.identity': { id: `p${at}` } } })
    const ours = structuredClone(base)
    ours.children.reverse()
    const theirs = structuredClone(base)
    theirs.children.push(parse('c\n').children[0]!)
    expect(mergeTree(base, ours, theirs).conflicts).toEqual([{ path: '/children/2', reason: 'concurrent-sequence-edit' }])
  })

  it('reports delete-edit when a moved sibling crosses the deleted node', () => {
    const result = mergeTree(parse('a\n\nb\n\nc\n'), parse('a\n\nc\n'), parse('c\n\na\n\nb\n'))
    expect(result).toEqual({ status: 'conflicted', tree: null,
      conflicts: [{ path: '/children/1', reason: 'delete-edit' }] })
  })

  it('does not reuse one surviving duplicate for two base siblings', () => {
    for (const [ours, theirs, expected] of [
      ['a\n\nb\n\nc\n', 'a\n\nb\n\na\n\nC\n', 'a\n\nb\n\nC\n'],
      ['b\n\na\n\nc\n', 'a\n\nb\n\nA\n\nc\n', 'b\n\nA\n\nc\n'],
    ] as const) {
      const result = mergeTree(parse('a\n\nb\n\na\n\nc\n'), parse(ours), parse(theirs))
      expect(result.status).toBe('merged')
      if (result.tree !== null) expect(write(result.tree)).toBe(expected)
    }
  })

  it('combines later edits when identical siblings are unchanged', () => {
    const result = mergeTree(parse('a\n\na\n\nb\n\nc\n'), parse('a\n\na\n\nB\n\nc\n'),
      parse('a\n\na\n\nb\n\nC\n'))
    expect(result.status).toBe('merged')
    if (result.tree !== null) expect(write(result.tree)).toBe('a\n\na\n\nB\n\nC\n')
  })

  it('coalesces only the shared copies of equal insertions', () => {
    const result = mergeTree(parse('a\n'), parse('a\n\nb\n'), parse('a\n\nb\n\nb\n'))
    expect(result.status).toBe('merged')
    if (result.tree !== null) expect(write(result.tree)).toBe('a\n\nb\n\nb\n')
  })

  it('refuses an ambiguous identical sibling with a concurrent edit', () => {
    const result = mergeTree(parse('a\n'), parse('a\n\na\n'), parse('A\n'))
    expect(result).toMatchObject({ status: 'conflicted', tree: null,
      conflicts: [{ reason: 'concurrent-sequence-edit' }] })
  })

  it('refuses competing moves and ambiguous duplicate siblings', () => {
    const moves = mergeTree(parse('a\n\nb\n\nc\n'), parse('b\n\na\n\nc\n'), parse('a\n\nc\n\nb\n'))
    expect(moves).toMatchObject({ status: 'conflicted', conflicts: [{ reason: 'concurrent-sequence-edit' }] })
    const duplicates = mergeTree(parse('a\n\na\n'), parse('b\n\na\n'), parse('a\n\nc\n'))
    expect(duplicates).toMatchObject({ status: 'conflicted', conflicts: [{ reason: 'concurrent-sequence-edit' }] })
  })

  it('refuses incompatible insertions with the same host identity', () => {
    const base = parse('a\n')
    const ours = parse('a\n\nb\n')
    const theirs = parse('a\n\nc\n')
    for (const tree of [base, ours, theirs]) {
      tree.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    }
    ours.children[1]!.data = { 'carve.identity': { id: 'new' } }
    theirs.children[1]!.data = { 'carve.identity': { id: 'new' } }
    expect(mergeTree(base, ours, theirs)).toMatchObject({ status: 'conflicted', tree: null,
      conflicts: [{ reason: 'identity-collision' }] })
  })

  it('refuses a reused insertion identity across different gaps', () => {
    const base = parse('a\n\nb\n')
    const ours = parse('x\n\na\n\nb\n')
    const theirs = parse('a\n\nb\n\ny\n')
    for (const tree of [base, ours, theirs]) {
      tree.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    }
    ours.children[0]!.data = { 'carve.identity': { id: 'new' } }
    theirs.children[2]!.data = { 'carve.identity': { id: 'new' } }
    expect(mergeTree(base, ours, theirs)).toMatchObject({ status: 'conflicted', tree: null,
      conflicts: [{ reason: 'identity-collision' }] })
  })

  describe('a move across the other side\'s insertion gap (carve#7777)', () => {
    const blocks = (names: string): string => `${names.split(' ').join('\n\n')}\n`
    const conflicts = (base: string, ours: string, theirs: string): unknown =>
      mergeTree(parse(blocks(base)), parse(blocks(ours)), parse(blocks(theirs))).conflicts

    it.each([
      ['A B C', 'C A B', 'A B X C', '/children/2'],
      ['A B C', 'A B X C', 'C A B', '/children/2'],
      ['A B C', 'B C A', 'X A B C', '/children/0'],
      ['A B C', 'C A B', 'A B C X', '/children/3'],
      ['A B C D', 'A B D C', 'A B X C D', '/children/2'],
      ['A B C D', 'A B X C D', 'B A C D', '/children/2'],
    ])('base %s, ours %s, theirs %s conflicts at %s', (base, ours, theirs, path) => {
      expect(conflicts(base, ours, theirs)).toEqual([{ path, reason: 'concurrent-sequence-edit' }])
    })

    it('reports each displaced gap of both sides once, in gap order', () => {
      expect(conflicts('A B', 'X A Y B', 'B A')).toEqual([
        { path: '/children/0', reason: 'concurrent-sequence-edit' },
        { path: '/children/1', reason: 'concurrent-sequence-edit' },
      ])
    })

    it.each([
      ['A B C D', 'D A B C', 'A B X C D', 'D A B X C'],
      ['A B C', 'B A C', 'B A X C', 'B A X C'],
      ['A B C', 'A C', 'A B X C', 'A X C'],
      ['A B C', 'C A B', 'C Y A B', 'C Y A B'],
    ])('base %s, ours %s, theirs %s merges as %s', (base, ours, theirs, expected) => {
      const result = mergeTree(parse(blocks(base)), parse(blocks(ours)), parse(blocks(theirs)))
      expect(result.conflicts).toEqual([])
      expect(result.tree && write(result.tree)).toBe(blocks(expected))
    })

    it('checks list items the same way', () => {
      expect(mergeTree(parse('- A\n- B\n- C\n'), parse('- C\n- A\n- B\n'), parse('- A\n- B\n- X\n- C\n')).conflicts)
        .toEqual([{ path: '/children/0/children/2', reason: 'concurrent-sequence-edit' }])
    })
  })

  it.each([
    ['A\n\nB\n\nC\n', 'B\n\nC\n\nA\n', 'B\n\nC\n'],
    ['A\n\nB\n\nC\n', 'B\n\nC\n', 'B\n\nC\n\nA\n'],
    ['A\n\nB\n', 'B\n\nA\n', 'B\n'],
  ])('reports deletion against a move at the base path (carve#7782)', (base, ours, theirs) => {
    expect(mergeTree(parse(base), parse(ours), parse(theirs))).toEqual({
      status: 'conflicted', tree: null, conflicts: [{ path: '/children/0', reason: 'delete-edit' }],
    })
  })
})

describe('C2-T-066 to C2-T-069 source patches', () => {
  it('uses zero edits for an unchanged tree and carries snapshot identity', () => {
    const original = snapshot('a\n')
    const unchanged = createSourcePatch(original, original.tree)
    expect(unchanged.status).toBe('ready')
    if (unchanged.status === 'ready') expect(unchanged.patch.edits).toEqual([])
    original.tree.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    original.tree.children[0]!.data = { 'carve.identity': { id: 'p1' } }
    const identity = createSourcePatch(original, original.tree)
    expect(identity.status).toBe('ready')
    if (identity.status === 'ready') expect(identity.patch.edits).toEqual([])
    const changedIdentity = structuredClone(original.tree)
    const paragraph = changedIdentity.children[0]
    if (paragraph?.type !== 'paragraph' || paragraph.children[0]?.type !== 'text') throw new Error('test shape')
    paragraph.children[0].value = 'b'
    expect(createSourcePatch(original, changedIdentity).status).toBe('ready')
    const assigned = snapshot('a\n')
    expect(createSourcePatch(assigned, changedIdentity).status).toBe('unresolved')
  })

  it('accepts a snapshot parsed with different result settings', () => {
    const source = '# Hi\n'
    const parsed = parseWithLayout(source, { headingIds: 'off' })
    const result = createSourcePatch({ source, tree: parsed.tree, layout: parsed.layout }, parsed.tree)
    expect(result).toMatchObject({ status: 'ready', patch: { edits: [] } })
  })

  it('carries host identities when two source blocks exchange positions', () => {
    const source = 'a\n\nb\n'
    const original = snapshot(source)
    original.tree.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    original.tree.children.forEach((node, at) => { node.data = { 'carve.identity': { id: `p${at}` } } })
    const target = structuredClone(original.tree)
    target.children.reverse()
    const result = createSourcePatch(original, target)
    expect(result.status).toBe('ready')
    if (result.status === 'ready') expect(applySourcePatch(source, result.patch)).toBe('b\n\na\n')
  })

  it('carries the only unmatched identity through a move and edit', () => {
    const source = 'a\n\nb\n'
    const original = snapshot(source)
    original.tree.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    original.tree.children.forEach((node, at) => { node.data = { 'carve.identity': { id: `p${at}` } } })
    const target = structuredClone(original.tree)
    target.children.reverse()
    const moved = target.children[0]
    if (moved?.type !== 'paragraph' || moved.children[0]?.type !== 'text') throw new Error('test shape')
    moved.children[0].value = 'B'
    const result = createSourcePatch(original, target)
    expect(result.status).toBe('ready')
    if (result.status === 'ready') expect(applySourcePatch(source, result.patch)).toBe('B\n\na\n')
  })

  it('narrows distant changes and preserves the separator', () => {
    const one = changed('a\n\nb\n', [[0, 'A']])
    expect(one.status).toBe('ready')
    if (one.status === 'ready') {
      expect(one.patch.edits).toEqual([{ startByte: 0, endByte: 1, replacement: 'A' }])
      expect(applySourcePatch('a\n\nb\n', one.patch)).toBe('A\n\nb\n')
    }
    const two = changed('a\n\nb\n', [[0, 'A'], [1, 'B']])
    expect(two.status).toBe('ready')
    if (two.status === 'ready') expect(two.patch.edits).toHaveLength(2)
  })

  it('keeps distant format edits separate across a removed blank line', () => {
    const source = 'a  \n\n\nmid\n\nb  \n'
    const result = formatSourcePatch(source)
    expect(result.status).toBe('ready')
    if (result.status !== 'ready') return
    expect(result.patch.edits.length).toBeGreaterThanOrEqual(2)
    const midStart = source.indexOf('mid')
    expect(result.patch.edits.every((edit) => edit.endByte <= midStart || edit.startByte >= midStart + 3)).toBe(true)
    expect(applySourcePatch(source, result.patch)).toBe(format(source))
  })

  it('uses UTF-8 byte offsets after multibyte text', () => {
    const result = changed('lead ä\n\nbody\n', [[1, 'tail']])
    expect(result.status).toBe('ready')
    if (result.status === 'ready') {
      expect(result.patch.edits[0]?.startByte).toBe(9)
      expect(applySourcePatch('lead ä\n\nbody\n', result.patch)).toBe('lead ä\n\ntail\n')
    }
  })

  it('preserves BOM, CRLF and unrelated authored blocks', () => {
    for (const [source, unchanged] of [
      ['\ufeffa\n\nb\n', '\ufeffa\n\n'],
      ['a\r\n\r\nb\r\n', 'a\r\n\r\n'],
      ['- a\n\n%% comment\n\nb\n', '- a\n\n%% comment\n\n'],
    ] as const) {
      const original = snapshot(source)
      const target = structuredClone(original.tree)
      const last = target.children.at(-1)
      if (last?.type !== 'paragraph' || last.children[0]?.type !== 'text') throw new Error('test shape')
      last.children[0].value = 'changed'
      const result = createSourcePatch(original, target)
      expect(result.status).toBe('ready')
      if (result.status === 'ready') expect(applySourcePatch(source, result.patch).startsWith(unchanged)).toBe(true)
    }
  })

  it('narrows a table cell, reference definition and list child edit', () => {
    for (const [source, desired] of [
      ['|= A |= B |\n| x | y |\n', '|= A |= B |\n| x | z |\n'],
      ['[x][id]\n\n[id]: /a\n', '[x][id]\n\n[id]: /b\n'],
      ['- a\n- b\n', '- a\n- c\n'],
    ] as const) {
      const result = createSourcePatch(snapshot(source), parse(desired))
      expect(result.status, source).toBe('ready')
      if (result.status === 'ready') {
        expect(result.patch.edits).toHaveLength(1)
        expect(applySourcePatch(source, result.patch)).toBe(desired)
      }
    }
  })

  it('inserts and deletes one top-level block without rewriting neighbors', () => {
    for (const [source, desired] of [
      ['a\n\nb\n', 'a\n\nc\n\nb\n'],
      ['a\n\nb\n', 'c\n\na\n\nb\n'],
      ['a\n\nb\n', 'a\n\nb\n\nc\n'],
      ['a\n\nb\n\nc\n', 'a\n\nc\n'],
      ['a\n\nb\n\nc\n', 'b\n\nc\n'],
      ['a\n\nb\n\nc\n', 'a\n\nb\n'],
      ['a', 'a\n\nb\n'],
    ] as const) {
      const result = createSourcePatch(snapshot(source), parse(desired))
      expect(result.status, source).toBe('ready')
      if (result.status === 'ready') expect(treesEqual(parse(applySourcePatch(source, result.patch)), parse(desired))).toBe(true)
    }
  })

  it('refuses a stale layout and an unspellable target', () => {
    const original = snapshot('a\n')
    const different = snapshot('b\n')
    expect(() => createSourcePatch({ ...original, layout: different.layout }, original.tree)).toThrow('does not describe')
    const list = snapshot('- a\n- b\n')
    const target = structuredClone(list.tree)
    const first = target.children[0]
    if (first?.type !== 'list' || first.children[0]?.type !== 'list_item') throw new Error('test shape')
    first.children[0].children = []
    expect(createSourcePatch(list, target)).toMatchObject({ status: 'unresolved',
      diagnostics: [{ code: 'structure-unspellable' }] })
  })

  it('rejects stale input, old versions, overlap and invalid UTF-8 boundaries', () => {
    const source = 'ä\na\n'
    expect(() => applySourcePatch('x', patch(source, []))).toThrow(CarveSourcePatchError)
    const old = patch(source, [])
    Reflect.set(old, 'version', 1)
    expect(() => applySourcePatch(source, old))
      .toThrow('/version')
    expect(() => applySourcePatch(source, patch(source, [{ startByte: 1, endByte: 2, replacement: 'x' }])))
      .toThrow('/edits/0/startByte')
    expect(() => applySourcePatch(source, patch(source, [
      { startByte: 0, endByte: 2, replacement: 'x' }, { startByte: 1, endByte: 3, replacement: 'y' },
    ]))).toThrow('/edits/1/startByte')
  })

  it('copies malformed bytes outside an edit without decoding them', () => {
    const source = Uint8Array.from([0xff, 0x61, 0x0a])
    const request = { ...patch('', [{ startByte: 1, endByte: 2, replacement: 'b' }]),
      sourceBytes: source.length, sourceFingerprint: sourceFingerprint(source) }
    expect(applySourcePatch(source, request)).toEqual(Uint8Array.from([0xff, 0x62, 0x0a]))
    const incomplete = Uint8Array.from([0xe2, 0x82, 0x61])
    const splitting = { ...patch('', [{ startByte: 1, endByte: 1, replacement: 'x' }]),
      sourceBytes: incomplete.length, sourceFingerprint: sourceFingerprint(incomplete) }
    expect(() => applySourcePatch(incomplete, splitting)).toThrow('invalid UTF-8 boundary')
  })

  it('applies insertion and deletion and rejects bad order, bounds and byte count', () => {
    const source = 'a\nb\n'
    expect(applySourcePatch(source, patch(source, [{ startByte: 1, endByte: 1, replacement: 'x' }]))).toBe('ax\nb\n')
    expect(applySourcePatch(source, patch(source, [{ startByte: 0, endByte: 1, replacement: '' }]))).toBe('\nb\n')
    expect(() => applySourcePatch(source, { ...patch(source, []), sourceBytes: 9 })).toThrow('stale source byte count')
    expect(() => applySourcePatch(source, { ...patch(source, []), sourceBytes: -1 })).toThrow('/sourceBytes')
    expect(() => applySourcePatch(source, { ...patch(source, []), sourceFingerprint: 'bad' }))
      .toThrow('/sourceFingerprint')
    expect(() => applySourcePatch(source, patch(source, [{ startByte: 0, endByte: 9, replacement: '' }]))).toThrow('/edits/0/endByte')
    expect(() => applySourcePatch(source, patch(source, [
      { startByte: 1, endByte: 1, replacement: 'x' }, { startByte: 1, endByte: 1, replacement: 'y' },
    ]))).toThrow('ambiguous insertion order')
  })

  it('formats to exactly the same bytes as the formatter', () => {
    const cases = ['a\n', 'a', 'a  \n', 'a  \n\nb  \n', '|= A |={>} B |\n| x | 2 |\n']
    for (const source of cases) {
      const result = formatSourcePatch(source)
      expect(result.status, source).toBe('ready')
      if (result.status === 'ready') expect(applySourcePatch(source, result.patch)).toBe(format(source))
    }
    const bytes = new TextEncoder().encode('a  \n')
    const result = formatSourcePatch(bytes)
    expect(result.status).toBe('ready')
    if (result.status === 'ready') {
      expect(applySourcePatch(bytes, result.patch)).toEqual(new TextEncoder().encode(format('a  \n')))
    }
    const malformed = Uint8Array.from([0xff, 0x0a])
    const repaired = formatSourcePatch(malformed)
    expect(repaired.status).toBe('ready')
    if (repaired.status === 'ready') {
      expect(applySourcePatch(malformed, repaired.patch))
        .toEqual(new TextEncoder().encode(format('\ufffd\n')))
    }
  })

  it('plans from a byte snapshot and keeps malformed bytes outside the changed block', () => {
    const source = Uint8Array.from([0xff, 0x0a, 0x0a, 0x62, 0x0a])
    const parsed = parseWithLayout(source)
    const target = parse(Uint8Array.from([0xff, 0x0a, 0x0a, 0x63, 0x0a]))
    const result = createSourcePatch({ source, tree: parsed.tree, layout: parsed.layout }, target)
    expect(result.status).toBe('ready')
    if (result.status === 'ready') {
      expect(applySourcePatch(source, result.patch)).toEqual(Uint8Array.from([0xff, 0x0a, 0x0a, 0x63, 0x0a]))
    }
  })
})
