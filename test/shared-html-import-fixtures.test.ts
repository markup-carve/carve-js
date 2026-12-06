import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { describe, expect, it } from 'vitest'
import { importDocument, ImportInputError, type ImportOptions } from '../public/import.ts'
import { encodeTree } from '../src/index.ts'

interface Loss { code: string, path?: string, range?: { startOffset: number, endOffset: number } }
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
interface Fixture {
  id: string
  format: 'html'
  input: string
  options: Omit<ImportOptions, 'from'>
  expected: { tree?: Record<string, object>, refusal?: string, carve?: string, losses: Loss[], lossesComplete?: boolean }
}
interface FixtureFile { format: 'html', cases: Fixture[] }
interface Manifest { formats: { html: { files: string[], expectedFails: { js: string[] } } } }

const root = join(import.meta.dirname, '../spec/spec/0.2/conformance/import')
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T
const manifest = readJson<Manifest>(join(root, 'manifest.json')).formats.html
const cases = manifest.files.flatMap(file => readJson<FixtureFile>(join(root, file)).cases)

function normalizedTree(tree: object, expected: object): object {
  const normalized = JSON.parse(JSON.stringify(tree, (key: string, value: JsonValue) => {
    if (key === 'pos' || key === 'segments' || key === 'srcByteLength') return undefined
    return value
  })) as Record<string, JsonValue>
  if (!Object.hasOwn(expected, 'extensions')) delete normalized['extensions']
  if (!Object.hasOwn(expected, 'data')) delete normalized['data']
  return normalized
}

function matchesLoss(expected: Loss, actual: Loss): boolean {
  return expected.code === actual.code &&
    (expected.path === undefined || expected.path === actual.path) &&
    (expected.range === undefined || isDeepStrictEqual(expected.range, actual.range))
}

function lossDifferences(expected: Loss[], actual: Loss[], complete: boolean): string[] {
  const remaining = [...actual]
  const differences: string[] = []
  const specificFirst = [...expected].sort((a, b) =>
    Number(b.path !== undefined) + Number(b.range !== undefined) - Number(a.path !== undefined) - Number(a.range !== undefined))
  for (const loss of specificFirst) {
    const index = remaining.findIndex(entry => matchesLoss(loss, entry))
    if (index < 0) differences.push(`missing ${JSON.stringify(loss)}`)
    else remaining.splice(index, 1)
  }
  if (complete) for (const loss of remaining) differences.push(`extra ${JSON.stringify(loss)}`)
  return differences
}

function mismatches(fixture: Fixture): string[] {
  try {
    const result = importDocument(fixture.input, { from: fixture.format, ...fixture.options })
    const differences: string[] = []
    if (fixture.expected.refusal !== undefined) differences.push(`expected refusal ${fixture.expected.refusal}`)
    if (fixture.expected.tree !== undefined &&
      !isDeepStrictEqual(normalizedTree(JSON.parse(encodeTree(result.tree)) as object, fixture.expected.tree), fixture.expected.tree)) {
      differences.push('tree')
    }
    if (fixture.expected.carve !== undefined && result.source !== fixture.expected.carve) differences.push('carve')
    differences.push(...lossDifferences(fixture.expected.losses, result.diagnostics,
      fixture.expected.lossesComplete === true))
    return differences
  } catch (error) {
    if (error instanceof ImportInputError && fixture.expected.refusal === 'import-input-invalid') return []
    return [`refusal ${error instanceof Error ? error.name : String(error)}`]
  }
}

// carve#7698 ratcheted these as passing for carve-js#6301, which is not merged yet; the pin of carve#7680 brings that
// ratchet along. Each stays an expected failure until #6301 lands, and one that passes fails this test as a stale hold.
const PIN_HOLDS: readonly string[] = ['ticket-carve-7515', 'ticket-carve-7547', 'ticket-carve-js-6173', 'ticket-carve-js-6194']

describe('shared HTML import fixtures at the pinned spec commit', () => {
  it('runs every manifest case and ratchets the expected failures', () => {
    expect(new Set(cases.map(fixture => fixture.id)).size).toBe(cases.length)
    const failures = cases.map(fixture => ({ id: fixture.id, differences: mismatches(fixture) }))
      .filter(result => result.differences.length > 0)
    const actual = failures.map(result => result.id).sort()
    expect(actual, JSON.stringify(failures, null, 2)).toEqual([...manifest.expectedFails.js, ...PIN_HOLDS].sort())
  })
})
