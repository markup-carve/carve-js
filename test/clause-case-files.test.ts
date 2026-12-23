import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { clauseCaseFiles, readClauseCases } from '../scripts/clause-cases.ts'
import { copyClauseCases } from '../scripts/pin-spec.ts'

const created: string[] = []
afterAll(() => { for (const directory of created) rmSync(directory, { recursive: true, force: true }) })

function conformance(files: Record<string, string[]>): string {
  const directory = mkdtempSync(join(tmpdir(), 'carve-clause-cases-'))
  created.push(directory)
  for (const [file, ids] of Object.entries(files)) {
    mkdirSync(join(directory, file, '..'), { recursive: true })
    writeFileSync(join(directory, file), JSON.stringify({ cases: ids.map((id) => ({ id })) }))
  }
  return directory
}

const ids = (directory: string): string[] => readClauseCases(directory).map((entry) => entry.id)

describe('clause case files', () => {
  it('reads the single file of an older pin as it stands', () => {
    expect(ids(conformance({ 'clause-cases.json': ['CC-010', 'CC-002'] }))).toEqual(['CC-010', 'CC-002'])
  })

  it('merges split files by case number', () => {
    const directory = conformance({ 'clause-cases/C2-B-001.json': ['CC-002', 'CC-1000'], 'clause-cases/C2-W-001.json': ['CC-010'] })
    expect(ids(directory)).toEqual(['CC-002', 'CC-010', 'CC-1000'])
  })

  it('replaces the copy of the single file and drops files the specification no longer holds', () => {
    const spec = conformance({ 'clause-cases/C2-B-001.json': ['CC-002'] })
    const single = conformance({ 'clause-cases.json': ['CC-001'] })
    const split = conformance({ 'clause-cases/C2-W-001.json': ['CC-001'] })
    for (const copy of [single, split]) {
      copyClauseCases(spec, copy)
      expect(clauseCaseFiles(copy)).toEqual(['clause-cases/C2-B-001.json'])
      expect(ids(copy)).toEqual(['CC-002'])
      expect(existsSync(join(copy, 'clause-cases.json'))).toBe(false)
    }
  })

  it('leaves the single file of an older specification to the plain copy, and drops a split copy', () => {
    const copy = conformance({ 'clause-cases.json': ['CC-002'], 'clause-cases/C2-B-001.json': ['CC-001'] })
    expect(copyClauseCases(conformance({ 'clause-cases.json': ['CC-002'] }), copy)).toBe(0)
    expect(ids(copy)).toEqual(['CC-002'])
  })

  it('keeps the copy when the specification has no cases', () => {
    const copy = conformance({ 'clause-cases.json': ['CC-001'] })
    const empty = conformance({})
    expect(() => copyClauseCases(empty, copy)).toThrow('no clause cases')
    mkdirSync(join(empty, 'clause-cases'))
    expect(() => copyClauseCases(empty, copy)).toThrow('no clause cases')
    expect(ids(copy)).toEqual(['CC-001'])
  })
})
