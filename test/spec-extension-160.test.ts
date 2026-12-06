import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { newCaseMismatches } from '../scripts/corpus-new.mjs'

it('runs the pinned standard wiki renderer case EXT-160', () => {
  const { cases } = JSON.parse(readFileSync('data/conformance/extensions.json', 'utf8')) as {
    cases: { id: string }[]
  }
  const entry = cases.find((row) => row.id === 'EXT-160')
  expect(entry).toBeDefined()
  expect(newCaseMismatches(entry)).toEqual([])
})
