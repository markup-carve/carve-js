import { describe, expect, it } from 'vitest'
import { applySourcePatch, CarveSourcePatchError, type SourcePatch } from '../src/source-patch.ts'
import { sourceFingerprint } from '../src/tree-patch.ts'

function patch(source: Uint8Array, edits: SourcePatch['edits']): SourcePatch {
  return { version: 2, sourceFingerprint: sourceFingerprint(source), sourceBytes: source.length,
    targetTreeFingerprint: sourceFingerprint('target'), edits }
}

describe('checked source patch access', () => {
  it('keeps an incomplete UTF-8 suffix outside the edit', () => {
    const source = Uint8Array.from([0x61, 0xe2, 0x82])
    const result = applySourcePatch(source, patch(source, [{ startOffset: 0, endOffset: 1, replacement: 'b' }]))
    expect(result).toEqual(Uint8Array.from([0x62, 0xe2, 0x82]))
  })

  it('reports a missing edit with the source patch error', () => {
    const source = Uint8Array.from([0x61])
    const edits = new Array<SourcePatch['edits'][number]>(1)
    expect(() => applySourcePatch(source, patch(source, edits)))
      .toThrow(new CarveSourcePatchError('/edits/0', 'invalid-patch', 'edit must be an object'))
  })
})
