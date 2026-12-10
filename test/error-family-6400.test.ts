import { describe, expect, it } from 'vitest'
import {
  applyPatch, applySourcePatch, CarveError, CarveInputError, CarveLayoutError, CarveOptionError, CarvePatchError,
  CarveSourcePatchError, CarveTreeError, createEditorSession, decodeTree, EditorChangeError, importDocument,
  ImportInputError, ImportLimitError, parse, type PatchOperation, render, sourceFingerprint, treeFingerprint, write,
} from '../public/index.ts'

function thrown(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error('expected a refusal')
}

function patchOf(source: string, edits: { startOffset: number, endOffset: number, replacement: string }[],
  fingerprint = sourceFingerprint(source)) {
  return { version: 2 as const, sourceBytes: new TextEncoder().encode(source).length, sourceFingerprint: fingerprint,
    targetTreeFingerprint: treeFingerprint(parse(source)), edits }
}

describe('one error family (carve-js#6400)', () => {
  it('every public refusal is a CarveError with its own name', () => {
    const errors = [
      thrown(() => render('a', { headingIds: 'upper' } as never)),
      thrown(() => render('x'.repeat(120000), { profile: 'comment' })),
      thrown(() => decodeTree('{')),
      thrown(() => write(parse('a'), { layout: [] as never })),
      thrown(() => applyPatch(parse('a'), [{ op: 'remove', path: '' }])),
      thrown(() => applySourcePatch('a', patchOf('a', [], `sha256:${'0'.repeat(64)}`))),
      thrown(() => createEditorSession('a').update([{ from: 0, to: 9, insert: '' }])),
      thrown(() => importDocument(1 as never, { from: 'html' })),
      thrown(() => importDocument('<p>a</p><p>b</p>', { from: 'html', maxNodes: 1 })),
    ]
    const names = errors.map((error) => (error as Error).name)
    expect(names).toEqual(['CarveOptionError', 'CarveInputError', 'CarveTreeError', 'CarveLayoutError', 'CarvePatchError',
      'CarveSourcePatchError', 'EditorChangeError', 'ImportInputError', 'ImportLimitError'])
    for (const error of errors) expect(error).toBeInstanceOf(CarveError)
    expect(errors[6]).toBeInstanceOf(EditorChangeError)
    expect(errors[6]).not.toBeInstanceOf(RangeError)
    expect(errors[7]).toMatchObject({ from: 'html', reason: 'invalid-input' })
    expect(errors[7]).toBeInstanceOf(ImportInputError)
    expect(errors[8]).toMatchObject({ from: 'html', option: 'maxNodes', limit: 1 })
    expect(errors[8]).toBeInstanceOf(ImportLimitError)
  })

  it('the input error keeps the profile and its limit', () => {
    const error = thrown(() => render('x'.repeat(120000), { profile: 'comment' })) as CarveInputError
    expect(error.profile).toBe('comment')
    expect(error.limit).toBeGreaterThan(0)
    expect(error.message).toContain(`${error.limit} bytes`)
  })

  it('an option error says why with a code', () => {
    const unknown = thrown(() => render('a', { nope: 1 } as never)) as CarveOptionError
    expect([unknown.option, unknown.path, unknown.reason]).toEqual(['nope', '/nope', 'unknown-option'])
    const value = thrown(() => render('a', { headingIds: 'upper' } as never)) as CarveOptionError
    expect(value.reason).toBe('invalid-value')
  })

  it('source patch reasons are stable codes, with the prose in the message', () => {
    const stale = thrown(() => applySourcePatch('a', patchOf('a', [], `sha256:${'0'.repeat(64)}`))) as CarveSourcePatchError
    expect([stale.path, stale.reason, stale.message]).toEqual(['', 'stale-source', '/: stale source fingerprint'])
    const reason = (edits: { startOffset: number, endOffset: number, replacement: string }[], source = 'ab') =>
      (thrown(() => applySourcePatch(source, patchOf(source, edits))) as CarveSourcePatchError).reason
    expect(reason([{ startOffset: 0, endOffset: 9, replacement: '' }])).toBe('out-of-bounds')
    expect(reason([{ startOffset: 1, endOffset: 2, replacement: '' }, { startOffset: 0, endOffset: 1, replacement: '' }]))
      .toBe('out-of-order-or-overlap')
    expect(reason([{ startOffset: 1, endOffset: 1, replacement: '' }], 'é')).toBe('invalid-utf8-boundary')
    expect(reason([{ startOffset: -1, endOffset: 0, replacement: '' }])).toBe('out-of-bounds')
    expect((thrown(() => applySourcePatch('a', { ...patchOf('a', []), version: 3 as 2 })) as CarveSourcePatchError).reason)
      .toBe('unsupported-version')
  })

  it('tree patch reasons separate the C2-T-045 cases', () => {
    const tree = parse('a')
    const reason = (patch: unknown[], fingerprint?: string) =>
      (thrown(() => applyPatch(tree, patch as PatchOperation[], fingerprint === undefined ? {} : { fingerprint })) as CarvePatchError)
        .reason
    expect(reason([], `sha256:${'0'.repeat(64)}`)).toBe('stale-tree')
    expect(reason([{ op: 'nope', path: '' }])).toBe('invalid-operation')
    expect(reason([{ op: 'remove', path: '/children/9' }])).toBe('missing-member')
    expect(reason([{ op: 'remove', path: '' }])).toBe('invalid-operation')
    expect(reason([{ op: 'test', path: '/type', value: 'x' }])).toBe('test-failed')
    const result = thrown(() => applyPatch(tree, [{ op: 'add', path: '/other', value: 1 }])) as CarvePatchError
    expect([result.path, result.reason]).toEqual(['/other', 'result-invalid'])
    expect(result.message).toBe('/other: the result is no tree: not a field of document')
  })

  it('tree and layout errors carry a code in reason', () => {
    const tree = thrown(() => decodeTree('{')) as CarveTreeError
    expect([tree.path, tree.reason, tree.message]).toEqual(['', 'json-syntax', '/: not JSON'])
    const layout = thrown(() => write(parse('a'), { layout: { version: 9 } as never })) as CarveLayoutError
    expect(layout.reason).toBe('invalid-record')
  })
})
