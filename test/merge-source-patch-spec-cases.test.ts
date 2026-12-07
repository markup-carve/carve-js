import { describe, expect, it } from 'vitest'
import staged from '../data/conformance/merge-source-patch.json' with { type: 'json' }
import { format, parse, parseWithLayout, treesEqual } from '../src/index.ts'
import { mergeTree } from '../src/tree-merge.ts'
import { applySourcePatch, createSourcePatch, formatSourcePatch, CarveSourcePatchError,
  type SourceEdit, type SourcePatch } from '../src/source-patch.ts'
import { sourceFingerprint } from '../src/tree-patch.ts'

interface StagedCase {
  id: string
  kind: string
  input?: { base: string, ours: string, theirs: string }
  source?: string
  targetSource?: string
  expectedSource?: string
  expectedEditCount?: number
  sourceFingerprint?: string
  sourceBytes?: number
  edits?: SourceEdit[]
  version?: number
  inputBytes?: string
  expectedBytes?: string
  expectedError?: { type: string, path: string } | null
  expectedConflict?: { reason: string, path: string }
}

const cases: readonly StagedCase[] = staged.cases
const byId = new Map(cases.map((entry) => [entry.id, entry]))

function required(id: string): StagedCase {
  const entry = byId.get(id)
  if (entry === undefined) throw new Error(`missing ${id}`)
  return entry
}

function requiredFields<K extends keyof StagedCase>(id: string, ...keys: K[]): StagedCase & Required<Pick<StagedCase, K>> {
  const entry = required(id)
  for (const key of keys) if (entry[key] === undefined || entry[key] === null) {
    throw new Error(`${id} is missing ${key}`)
  }
  return entry as StagedCase & Required<Pick<StagedCase, K>>
}

type PatchFixture = StagedCase & Required<Pick<StagedCase, 'sourceFingerprint' | 'sourceBytes' | 'edits'>>

function fixturePatch(entry: PatchFixture): SourcePatch {
  const result: SourcePatch = { version: 2, sourceFingerprint: entry.sourceFingerprint,
    sourceBytes: entry.sourceBytes, targetTreeFingerprint: sourceFingerprint('fixture target'), edits: entry.edits }
  if (entry.version !== undefined) Reflect.set(result, 'version', entry.version)
  return result
}

describe('staged C2-T-063 to C2-T-069 cases with concrete inputs', () => {
  for (let number = 3124; number <= 3129; number++) {
    const entry = requiredFields(`CC-${number}`, 'input', 'expectedSource')
    it(entry.id, () => {
      const input = entry.input
      const merged = mergeTree(parse(input.base), parse(input.ours), parse(input.theirs))
      expect(merged.status).toBe('merged')
      if (merged.tree !== null) expect(treesEqual(merged.tree, parse(entry.expectedSource))).toBe(true)
    })
  }

  for (const id of ['CC-3315', 'CC-3316']) {
    const entry = requiredFields(id, 'input')
    it(entry.id, () => {
      const input = entry.input
      const merged = mergeTree(parse(input.base), parse(input.ours), parse(input.theirs))
      expect(merged).toEqual({ status: 'conflicted', tree: null, conflicts: [entry.expectedConflict] })
    })
  }

  {
    const entry = requiredFields('CC-3317', 'input', 'expectedSource')
    it(entry.id, () => {
      const input = entry.input
      const merged = mergeTree(parse(input.base), parse(input.ours), parse(input.theirs))
      expect(merged.status).toBe('merged')
      if (merged.tree !== null) expect(treesEqual(merged.tree, parse(entry.expectedSource))).toBe(true)
    })
  }

  for (let number = 3151; number <= 3154; number++) {
    const entry = requiredFields(`CC-${number}`, 'source', 'targetSource', 'expectedEditCount')
    it(entry.id, () => {
      const source = entry.source
      const parsed = parseWithLayout(source)
      const target = parse(entry.targetSource)
      const result = createSourcePatch({ source, tree: parsed.tree, layout: parsed.layout }, target)
      expect(result.status).toBe('ready')
      if (result.status !== 'ready') return
      expect(result.patch.edits).toHaveLength(entry.expectedEditCount)
      expect(treesEqual(parse(applySourcePatch(source, result.patch)), target)).toBe(true)
    })
  }

  for (let number = 3166; number <= 3179; number++) {
    const entry = requiredFields(`CC-${number}`, 'sourceFingerprint', 'sourceBytes', 'edits')
    it(entry.id, () => {
      const input = entry.inputBytes === undefined ? requiredFields(entry.id, 'source').source : Uint8Array.from(
        entry.inputBytes.split(' ').map((part) => Number.parseInt(part, 16)))
      const patch = fixturePatch(entry)
      if (entry.expectedError !== undefined && entry.expectedError !== null) {
        try {
          if (typeof input === 'string') applySourcePatch(input, patch)
          else applySourcePatch(input, patch)
          throw new Error('expected refusal')
        } catch (error) {
          expect(error).toBeInstanceOf(CarveSourcePatchError)
          if (error instanceof CarveSourcePatchError) expect(error.path).toBe(entry.expectedError.path)
        }
      } else if (typeof input === 'string') {
        expect(applySourcePatch(input, patch)).toBe(entry.expectedSource)
      } else {
        expect(applySourcePatch(input, patch)).toEqual(Uint8Array.from(
          requiredFields(entry.id, 'expectedBytes').expectedBytes.split(' ').map((part) => Number.parseInt(part, 16))))
      }
    })
  }

  for (const id of ['CC-3180', 'CC-3181']) {
    const entry = requiredFields(id, 'source')
    it(entry.id, () => {
      const source = entry.source
      const result = formatSourcePatch(source)
      expect(result.status).toBe('ready')
      if (result.status !== 'ready') return
      if (entry.expectedEditCount !== undefined) expect(result.patch.edits).toHaveLength(entry.expectedEditCount)
      expect(applySourcePatch(source, result.patch)).toBe(entry.expectedSource ?? format(source))
    })
  }
})
