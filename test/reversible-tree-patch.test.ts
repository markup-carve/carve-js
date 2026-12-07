import { describe, expect, it } from 'vitest'
import { applyReversibleTreePatch, CarveReversiblePatchError, CarveTreeError, createReversibleTreePatch, parse,
  summarizeTreeChanges, treesEqual, type ReadonlyDocumentNode, type ReversibleTreePatch } from '../public/index.ts'

describe('reversible tree patches (C2-T-070 to C2-T-073)', () => {
  it('stores both directions and binds their endpoints', () => {
    const before = parse('a\n')
    const after = parse('b\n')
    const patch = createReversibleTreePatch(before, after)
    const serialized = JSON.parse(JSON.stringify(patch)) as ReversibleTreePatch
    expect(treesEqual(applyReversibleTreePatch(before, serialized, 'forward'), after)).toBe(true)
    expect(treesEqual(applyReversibleTreePatch(after, serialized, 'inverse'), before)).toBe(true)
    expect(summarizeTreeChanges(before, after)).toMatchObject([
      { kind: 'changed', path: '/children/0/children/0', field: 'value' },
    ])
    expect(() => applyReversibleTreePatch(parse('else\n'), patch, 'forward')).toThrow(CarveReversiblePatchError)
    try {
      applyReversibleTreePatch(before, { ...patch, afterFingerprint: patch.beforeFingerprint }, 'forward')
      throw new Error('expected a fingerprint mismatch')
    } catch (error) {
      expect(error).toBeInstanceOf(CarveReversiblePatchError)
      expect((error as CarveReversiblePatchError).path).toBe('/afterFingerprint')
    }
  })

  it('distinguishes malformed version fields from unsupported versions', () => {
    const tree = parse('a\n')
    for (const malformed of [{}, []]) {
      try {
        applyReversibleTreePatch(tree, malformed as never, 'forward')
        throw new Error('malformed patch accepted')
      } catch (error) {
        expect(error).toBeInstanceOf(CarveReversiblePatchError)
        expect((error as CarveReversiblePatchError).reason).toBe('invalid-patch')
      }
    }
    const patch = createReversibleTreePatch(tree, tree)
    let unsupported: CarveReversiblePatchError | undefined
    try { applyReversibleTreePatch(tree, { ...patch, version: 1 } as never, 'forward') } catch (error) {
      if (error instanceof CarveReversiblePatchError) unsupported = error
    }
    expect(unsupported?.reason).toBe('unsupported-version')
    expect(unsupported?.path).toBe('/version')
  })

  it('refuses cyclic in-memory operations with a typed path', () => {
    const tree = parse('a\n')
    const patch = createReversibleTreePatch(tree, tree)
    const cyclic: { self?: object } = {}
    cyclic.self = cyclic
    expect(() => applyReversibleTreePatch(tree, {
      ...patch, forward: [{ op: 'replace', path: '/children/0', value: cyclic }],
    }, 'forward')).toThrowError(new CarveReversiblePatchError('/forward/0/value', 'invalid-patch'))
  })

  it('rejects a malformed inverse before forward replay', () => {
    const tree = parse('a\n')
    const patch = createReversibleTreePatch(tree, tree)
    expect(() => applyReversibleTreePatch(tree, { ...patch, inverse: [null] } as never, 'forward'))
      .toThrowError(new CarveReversiblePatchError('/inverse/0/op', 'invalid-patch'))
    expect(() => applyReversibleTreePatch(tree, { ...patch, inverse: [{ op: 'copy', path: '/children' }] } as never,
      'forward')).toThrowError(new CarveReversiblePatchError('/inverse/0/from', 'invalid-patch'))
    expect(() => applyReversibleTreePatch(tree, { ...patch, inverse: [{ op: 'remove', path: '/children/~2' }] } as never,
      'forward')).toThrowError(new CarveReversiblePatchError('/inverse/0/path', 'invalid-patch'))
  })

  it('keeps equal trees as an empty two-way patch', () => {
    const tree = parse('a\n')
    const patch = createReversibleTreePatch(tree, tree)
    expect(patch.forward).toEqual([])
    expect(patch.inverse).toEqual([])
    expect(patch.beforeFingerprint).toBe(patch.afterFingerprint)
    expect(summarizeTreeChanges(tree, tree)).toEqual([])
  })

  it('ignores source positions in the summary while binding them in the patch', () => {
    const before = parse('a\n')
    const after = structuredClone(before)
    delete after.children[0]?.pos
    const patch = createReversibleTreePatch(before, after)
    expect(patch.beforeFingerprint).not.toBe(patch.afterFingerprint)
    expect(summarizeTreeChanges(before, after)).toEqual([])
    expect(treesEqual(applyReversibleTreePatch(before, patch, 'forward'), after)).toBe(true)
  })

  it('reports an identity-bound sibling reorder as a move', () => {
    const before = parse('a\n\nb\n')
    before.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    before.children.forEach((node, at) => { node.data = { 'carve.identity': { id: `p${at}` } } })
    const after = structuredClone(before)
    after.children.reverse()
    const changes = summarizeTreeChanges(before, after)
    expect(changes.some(change => change.kind === 'moved')).toBe(true)
    const patch = createReversibleTreePatch(before, after)
    expect(treesEqual(applyReversibleTreePatch(before, patch, 'forward'), after)).toBe(true)
  })

  it('uses the old path when a moved identity changes node type', () => {
    const before = parse('a\n\nb\n')
    before.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    before.children.forEach((node, at) => { node.data = { 'carve.identity': { id: `p${at}` } } })
    const after = structuredClone(before)
    after.children.reverse()
    after.children[0] = parse('# b\n').children[0]!
    after.children[0]!.data = { 'carve.identity': { id: 'p1' } }
    expect(summarizeTreeChanges(before, after)).toContainEqual({
      kind: 'removed', path: '/children/1', nodeType: 'paragraph',
    })
  })

  it('matches unique structural siblings and keeps identity edits as data changes', () => {
    const before = parse('a\n\nb\n\nc\n')
    const after = parse('b\n\na\n\nc\n')
    expect(summarizeTreeChanges(before, after).map(change => change.kind)).toEqual(['moved'])

    const identified = parse('a\n')
    identified.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    identified.children[0]!.data = { 'carve.identity': { id: 'one' } }
    const edited = structuredClone(identified)
    edited.children[0]!.data = { 'carve.identity': { id: 'two' } }
    expect(summarizeTreeChanges(identified, edited)).toMatchObject([
      { kind: 'changed', path: '/children/0', field: 'data' },
    ])
  })

  it('keeps extension data named pos and reports a node-type replacement', () => {
    const before = parse('a\n')
    before.extensions = [{ name: 'example.meta', version: '1', required: false, slots: [] }]
    before.children[0]!.data = { 'example.meta': { pos: 1 } }
    const after = structuredClone(before)
    after.children[0]!.data = { 'example.meta': { pos: 2 } }
    expect(summarizeTreeChanges(before, after)).not.toEqual([])

    const replaced = summarizeTreeChanges(parse('a\n'), parse('# A\n'))
    expect(replaced.map(change => change.kind)).toEqual(['removed', 'added'])
  })

  it('does not guess a move among duplicate siblings', () => {
    const before = parse('a\n\na\n\nb\n')
    const after = parse('a\n\nb\n\na\n')
    const kinds = summarizeTreeChanges(before, after).map(change => change.kind)
    expect(kinds).toContain('removed')
    expect(kinds).toContain('added')
    expect(kinds).not.toContain('moved')
  })

  it('treats a type and pos inside extension data as semantic fields', () => {
    const before = parse('a\n')
    before.extensions = [{ name: 'example.meta', version: '1', required: false, slots: [] }]
    before.children[0]!.data = { 'example.meta': { type: 'metadata', pos: 1 } }
    const after = structuredClone(before)
    after.children[0]!.data = { 'example.meta': { type: 'metadata', pos: 2 } }
    expect(summarizeTreeChanges(before, after)).not.toEqual([])
  })

  it('finds inline edits inside metadata and ignores metadata source positions', () => {
    const before = parse('a\n')
    before.metadata = { title: [{ type: 'text', value: 'old' }] }
    const after = structuredClone(before)
    after.metadata!.title![0] = { type: 'text', value: 'new' }
    expect(summarizeTreeChanges(before, after)).toMatchObject([
      { kind: 'changed', path: '/metadata/title/0', field: 'value', nodeType: 'text' },
    ])
  })

  it('keeps a unique sibling move visible beside an insertion and edit', () => {
    const before = parse('a\n\nb\n\nc\n')
    const after = parse('c\n\na changed\n\nb\n\nd\n')
    const changes = summarizeTreeChanges(before, after)
    expect(changes.some(change => change.kind === 'moved' && change.nodeType === 'paragraph')).toBe(true)
    expect(changes.some(change => change.kind === 'added' && change.nodeType === 'paragraph')).toBe(true)
    expect(changes.some(change => change.kind === 'changed' && change.field === 'value')).toBe(true)
  })

  it('reports a scalar array by its schema field', () => {
    const before = parse('a\n')
    before.metadata = { authors: ['Ada'] }
    const after = structuredClone(before)
    after.metadata!.authors = ['Ada', 'Grace']
    expect(summarizeTreeChanges(before, after)).toMatchObject([
      { kind: 'changed', path: '/metadata', field: 'authors' },
    ])
  })

  it('pairs an edited sibling after an unrelated insertion', () => {
    const before = parse('a\n\nb\n')
    const after = parse('x\n\na edited\n\nb\n')
    expect(summarizeTreeChanges(before, after)).toMatchObject([
      { kind: 'added', path: '/children/0' },
      { kind: 'changed', path: '/children/1/children/0', field: 'value' },
    ])
  })

  it('descends through metadata header records', () => {
    const before = parse('a\n')
    const block = parse('old\n').children[0]
    if (block?.type !== 'paragraph') throw new Error('paragraph missing')
    before.metadata = { headers: [{ placement: 'first', children: [block] }] }
    const after = structuredClone(before)
    const header = after.metadata?.headers?.[0]?.children[0]
    if (header?.type !== 'paragraph' || header.children[0]?.type !== 'text') throw new Error('header missing')
    header.children[0].value = 'new'
    expect(summarizeTreeChanges(before, after)).toMatchObject([
      { kind: 'changed', path: '/metadata/headers/0/children/0/children/0', field: 'value' },
    ])
  })

  it('orders edits, moves and additions by the later tree', () => {
    const before = parse('a\n\nb\n\nc\n')
    const after = parse('c\n\na edited\n\nb\n\nd\n')
    const changes = summarizeTreeChanges(before, after)
    expect(changes.map(change => change.path)).toEqual([
      '/children/1/children/0', '/children/2', '/children/3',
    ])
  })

  it('matches a textless node edit after an inserted sibling', () => {
    const before = parse('![](/a)\n')
    const after = parse('x\n\n![](/b)\n')
    expect(summarizeTreeChanges(before, after)).toMatchObject([
      { kind: 'added', path: '/children/0' },
      { kind: 'changed', path: '/children/1/children/0', field: 'src' },
    ])
  })

  it('keeps unchanged duplicates while reporting a separate sibling edit', () => {
    const before = parse('a\n\na\n\nb\n')
    const after = parse('a\n\na\n\nb changed\n')
    expect(summarizeTreeChanges(before, after)).toMatchObject([
      { kind: 'changed', path: '/children/2/children/0', field: 'value' },
    ])
  })

  it('does not pair unrelated siblings across a matching anchor', () => {
    const changes = summarizeTreeChanges(parse('a\n\nb\n'), parse('b\n\nc\n'))
    expect(changes.map(change => change.kind)).toEqual(['removed', 'added'])
  })

  it('does not use an incompatible identity declaration for moves', () => {
    const before = parse('a\n\nb\n')
    before.extensions = [{ name: 'carve.identity', version: '2', required: false, slots: [] }]
    before.children.forEach((node, at) => { node.data = { 'carve.identity': { id: `p${at}` } } })
    const after = structuredClone(before)
    after.children.reverse()
    for (const node of after.children) {
      if (node.type === 'paragraph' && node.children[0]?.type === 'text') node.children[0].value += '!'
    }
    const changes = summarizeTreeChanges(before, after)
    expect(changes.some(change => change.kind === 'moved')).toBe(false)
  })

  it('keeps an aligned field edit beside an unchanged sibling', () => {
    expect(summarizeTreeChanges(parse('a\n\nb\n'), parse('a\n\nc\n'))).toMatchObject([
      { kind: 'changed', path: '/children/1/children/0', field: 'value' },
    ])
  })

  it('ignores positions under a metadata field named data', () => {
    const before = parse('a\n')
    const paragraph = parse('x\n').children[0]
    if (paragraph?.type !== 'paragraph' || paragraph.children[0]?.type !== 'text') throw new Error('text missing')
    before.metadata = { fields: { data: { kind: 'inlines', value: [paragraph.children[0]] } } }
    const after = structuredClone(before)
    const field = after.metadata?.fields?.['data']
    if (field?.kind !== 'inlines') throw new Error('inline field missing')
    delete field.value[0]?.pos
    expect(summarizeTreeChanges(before, after)).toEqual([])
  })

  it('attributes a move to a sibling whose path changed', () => {
    const changes = summarizeTreeChanges(parse('a\n\nb\n\nc\n'), parse('c\n\nb\n'))
    const moves = changes.filter(change => change.kind === 'moved')
    expect(moves).toMatchObject([{ beforePath: '/children/2', afterPath: '/children/0' }])
  })

  it('reports the moved sibling in a three-item rotation', () => {
    const changes = summarizeTreeChanges(parse('a\n\nb\n\nc\n'), parse('c\n\na\n\nb\n'))
    expect(changes.filter(change => change.kind === 'moved')).toMatchObject([
      { beforePath: '/children/2', afterPath: '/children/0' },
    ])
  })

  it('uses the stationary sibling as an anchor in a full reversal', () => {
    const changes = summarizeTreeChanges(parse('a\n\nb\n\nc\n'), parse('c\n\nb\n\na\n'))
    expect(changes.filter(change => change.kind === 'moved')).toMatchObject([
      { beforePath: '/children/2', afterPath: '/children/0' },
      { beforePath: '/children/0', afterPath: '/children/2' },
    ])
  })

  it('orders changed keys as the encoded tree does', () => {
    const before = parse('x\n')
    before.metadata = { fields: { Z: { kind: 'string', value: 'old' }, a: { kind: 'string', value: 'old' } } }
    const after = structuredClone(before)
    after.metadata!.fields!['Z']!.value = 'new'
    after.metadata!.fields!['a']!.value = 'new'
    expect(summarizeTreeChanges(before, after).map(change => change.path)).toEqual([
      '/metadata/fields/Z', '/metadata/fields/a',
    ])
  })

  it('orders numeric metadata keys as object keys', () => {
    const before = parse('x\n')
    before.metadata = { fields: { '10': { kind: 'string', value: 'old' }, '2': { kind: 'string', value: 'old' } } }
    const after = structuredClone(before)
    after.metadata!.fields!['10']!.value = 'new'
    after.metadata!.fields!['2']!.value = 'new'
    expect(summarizeTreeChanges(before, after).map(change => change.path)).toEqual([
      '/metadata/fields/10', '/metadata/fields/2',
    ])
  })

  it('keeps an aligned edit beside duplicate siblings', () => {
    expect(summarizeTreeChanges(parse('a\n\na\n'), parse('a\n\nb\n'))).toMatchObject([
      { kind: 'changed', path: '/children/1/children/0', field: 'value' },
    ])
  })

  it('matches duplicate siblings shifted by a leading insertion', () => {
    expect(summarizeTreeChanges(parse('a\n\na\n'), parse('x\n\na\n\na\n'))).toMatchObject([
      { kind: 'added', path: '/children/0', nodeType: 'paragraph' },
    ])
  })

  it('keeps duplicate siblings across an interior insertion', () => {
    expect(summarizeTreeChanges(parse('a\n\na\n\nc\n'), parse('a\n\nc\n\na\n\nc\n'))).toMatchObject([
      { kind: 'added', path: '/children/1', nodeType: 'paragraph' },
    ])
  })

  it('reports the removed child of a surviving empty container', () => {
    const before = parse('> a\n\nb\n')
    const after = parse('>\n\nb\n')
    expect(summarizeTreeChanges(before, after)).toEqual([
      { kind: 'removed', path: '/children/0/children/0', nodeType: 'paragraph' },
    ])
  })

  it('reports a unique child moved between parents', () => {
    const before = parse('> a\n\n> b\n')
    const after = structuredClone(before)
    const source = after.children[0]
    const target = after.children[1]
    if (source?.type !== 'block_quote' || target?.type !== 'block_quote') throw new Error('quotes missing')
    const child = source.children.shift()
    if (child === undefined) throw new Error('child missing')
    target.children.push(child)
    expect(summarizeTreeChanges(before, after)).toContainEqual({ kind: 'moved', path: '/children/1/children/1',
      beforePath: '/children/0/children/0', afterPath: '/children/1/children/1', nodeType: 'paragraph' })
  })

  it('keeps a field edit on an identity-bound cross-parent move', () => {
    const before = parse('> a\n\n> b\n')
    before.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    const source = before.children[0]
    if (source?.type !== 'block_quote' || source.children[0]?.type !== 'paragraph') throw new Error('source missing')
    source.children[0].data = { 'carve.identity': { id: 'moved' } }
    const after = structuredClone(before)
    const oldParent = after.children[0]
    const newParent = after.children[1]
    if (oldParent?.type !== 'block_quote' || newParent?.type !== 'block_quote') throw new Error('quotes missing')
    const child = oldParent.children.shift()
    if (child?.type !== 'paragraph' || child.children[0]?.type !== 'text') throw new Error('child missing')
    child.children[0].value = 'edited'
    newParent.children.push(child)
    const changes = summarizeTreeChanges(before, after)
    expect(changes).toContainEqual({ kind: 'moved', path: '/children/1/children/1',
      beforePath: '/children/0/children/0', afterPath: '/children/1/children/1', nodeType: 'paragraph' })
    expect(changes).toContainEqual({ kind: 'changed', path: '/children/1/children/1/children/0',
      nodeType: 'text', field: 'value' })
  })

  it('reports a cross-parent move when the parents swap places', () => {
    const identity = (id: string) => ({ 'carve.identity': { id } })
    const before = parse('> a\n\n> b\n')
    before.extensions = [{ name: 'carve.identity', version: '1', required: false, slots: [] }]
    const [first, second] = before.children
    if (first?.type !== 'block_quote' || second?.type !== 'block_quote') throw new Error('quotes missing')
    first.data = identity('q0')
    second.data = identity('q1')
    const after = structuredClone(before)
    const [q0, q1] = after.children
    if (q0?.type !== 'block_quote' || q1?.type !== 'block_quote') throw new Error('quotes missing')
    q1.children.push(...q0.children.splice(0))
    after.children = [q1, q0]
    expect(summarizeTreeChanges(before, after)).toEqual([
      { kind: 'moved', path: '/children/0/children/1', beforePath: '/children/0/children/0',
        afterPath: '/children/0/children/1', nodeType: 'paragraph' },
      { kind: 'moved', path: '/children/1', beforePath: '/children/0', afterPath: '/children/1',
        nodeType: 'block_quote' },
    ])
  })

  it('rejects invalid noncloneable trees before cloning', () => {
    const tree = parse('a\n')
    tree.children[0]!.data = { callback: () => true } as never
    expect(() => createReversibleTreePatch(tree, tree)).toThrow(CarveTreeError)
    expect(() => summarizeTreeChanges(tree, tree)).toThrow(CarveTreeError)
    const valid = parse('a\n')
    const patch = createReversibleTreePatch(valid, valid)
    expect(() => applyReversibleTreePatch(tree, patch, 'forward')).toThrow(CarveTreeError)
  })

  it('accepts deeply readonly inputs without changing them', () => {
    const before: ReadonlyDocumentNode = parse('a\n')
    const after: ReadonlyDocumentNode = parse('b\n')
    const patch = createReversibleTreePatch(before, after)
    expect(summarizeTreeChanges(before, after)).toHaveLength(1)
    expect(treesEqual(applyReversibleTreePatch(before, patch, 'forward'), after)).toBe(true)
  })
})
