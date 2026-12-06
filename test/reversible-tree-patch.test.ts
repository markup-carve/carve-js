import { describe, expect, it } from 'vitest'
import { applyReversibleTreePatch, CarveReversiblePatchError, createReversibleTreePatch, parse,
  summarizeTreeChanges, treesEqual, type ReversibleTreePatch } from '../public/index.ts'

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
})
