import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { newCaseMismatches } from '../scripts/corpus-new.mjs'

const clauses = JSON.parse(readFileSync('data/conformance/clause-cases.json', 'utf8')) as { cases: { id: string }[] }
const extensions = JSON.parse(readFileSync('data/conformance/extensions.json', 'utf8')) as { cases: { id: string }[] }

describe('carve#7781 pinned semantic name cases', () => {
  for (let number = 3324; number <= 3334; number++) {
    const id = `CC-${number}`
    it(id, () => {
      const entry = clauses.cases.find((row) => row.id === id)
      expect(entry).toBeDefined()
      expect(newCaseMismatches(entry), id).toEqual([])
    })
  }

  it('EXT-161', () => {
    const entry = extensions.cases.find((row) => row.id === 'EXT-161')
    expect(entry).toBeDefined()
    expect(newCaseMismatches(entry)).toEqual([])
  })
})
