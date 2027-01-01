import { sourceConforms } from '../scripts/written-source.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { describe, expect, it } from 'vitest'
import { importDocument, ImportInputError, ImportLimitError, type ImportOptions, type Format } from '../import/src/index.ts'
import { importDocument as importHtmlDocument, type CoreImportOptions as HtmlImportOptions } from '../public/import.ts'
import { CarveRenderError, encodeTree } from '../src/index.ts'
import { type Holds, judgeHolds } from '../scripts/holds.ts'

interface Loss { code: string, path?: string, range?: { startOffset: number, endOffset: number } }
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
interface Fixture {
  id: string
  format: string
  input: string
  inputParts?: { text: string, repeat: number }[]
  options: Omit<ImportOptions, 'from'>
  expected: { tree?: object, refusal?: string, carve?: string, losses: Loss[], lossesComplete?: boolean }
}
interface FixtureFile { format: string, cases: Fixture[] }
interface FormatManifest { from?: Format, files: string[], expectedFails: { js: string[] } }
interface Manifest { formats: Record<string, FormatManifest> }

const root = join(import.meta.dirname, '../spec/spec/0.2/conformance/import')
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T
const manifest = readJson<Manifest>(join(root, 'manifest.json')).formats
// Engine fixes can precede the next spec pin; omit their stale expected-failure rows until that pin moves.
const resolvedImportCases: ReadonlySet<string> = new Set<string>()
// Pinned cases whose expected output a later ruling replaced, dropped from the ratchet until the next pin updates them.
const supersededImportCases: ReadonlySet<string> = new Set<string>([
  // carve#8042: this pinned Rust-origin row expects success for the misspelled core key tabGroup.
  'test-html-c0df670900',
])
// Ruled expectations that correct a pinned fixture, until the spec pin moves past them.
const correctedExpectations: ReadonlyMap<string, Partial<Fixture['expected']>> = new Map<string, Partial<Fixture['expected']>>([
  // carve#9018, C2-M-022: a <br> in a code span is one space; the pinned rows join the text around it.
  ...readJson<Fixture[]>(join(import.meta.dirname, '../import/test/fixtures/html-code-line-break-9018.json'))
    .filter(({ id }) => id === 'test-html-8484e8b355' || id === 'test-html-a3482dcc8f').map(({ id, expected }) => [id, expected] as const),
  // carve#8906, C2-W-145: a cell with both counts is written with the marks of both; the pinned rows drop its rowspan.
  ['test-html-8495b8fdcf', { carve: '| A | < | B |\n| ^ | < | C |\n', losses: [] }],
  ['test-html-a08e375c45', { carve: '| a | < | b |\n| ^ | < | c |\n| 1 | 2 | 3 |\n', losses: [] }],
  ['test-html-daf1ab6a11', { carve: '| a | < | b |\n| ^ | < | c |\n| 1 | 2 | 3 |\n', losses: [] }],
])

// carve#8832: with GFM the GitHub anchor of a heading wins over an equal generated id and over a match by case alone.
const respelledFragments: ReadonlyMap<string, readonly [from: string, to: string]> = new Map([
  ['ticket-carve-8811-own-id', ['#x-2', '#x-3']],
  ['test-gfm-581639aa77', ['#fn1', '#Fn1']],
  ['test-gfm-b965d7c558', ['#fn1', '#Fn1']],
  ['test-gfm-87b18e89ef', ['#foo', '#Foo']],
])

function withRespelledFragment(fixture: Fixture): Fixture {
  const respelled = respelledFragments.get(fixture.id)
  if (respelled === undefined) return fixture
  return { ...fixture, expected: JSON.parse(JSON.stringify(fixture.expected).replaceAll(...respelled)) as Fixture['expected'] }
}

// Pinned djot cases whose outer list a later reading makes tight, with the Carve that reading writes.
const tightOuterList: ReadonlyMap<string, string> = new Map<string, string>()

function withTightOuterList(fixture: Fixture): Fixture {
  const carve = tightOuterList.get(fixture.id)
  if (carve === undefined || fixture.expected.tree === undefined) return fixture
  const tree = structuredClone(fixture.expected.tree) as { children: { spacing?: string }[] }
  tree.children[0]!.spacing = 'tight'
  return { ...fixture, expected: { ...fixture.expected, tree, carve } }
}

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

/** C2-T-040: both import errors take the category `import-input-invalid`. */
function isInputRefusal(error: unknown): boolean {
  return error instanceof ImportInputError || error instanceof ImportLimitError
}

function mismatches(fixture: Fixture, from: Format): string[] {
  try {
    const input = fixture.inputParts?.map(part => part.text.repeat(part.repeat)).join('') ?? fixture.input
    const result = from === 'html'
      ? importHtmlDocument(input, { from, ...fixture.options } as HtmlImportOptions)
      : importDocument(input, { from, ...fixture.options })
    const differences: string[] = []
    if (fixture.expected.refusal !== undefined) differences.push(`expected refusal ${fixture.expected.refusal}`)
    if (fixture.expected.tree !== undefined &&
      !isDeepStrictEqual(normalizedTree(JSON.parse(encodeTree(result.tree)) as object, fixture.expected.tree), fixture.expected.tree)) {
      differences.push('tree')
    }
    const losses = result.diagnostics.filter(diagnostic => diagnostic.channel !== 'import-assessment')
    const sameLosses = (): boolean => lossDifferences(fixture.expected.losses, losses, true).length === 0
    if (fixture.expected.carve !== undefined && !sourceConforms(fixture.expected.carve, result.source, sameLosses)) differences.push('carve')
    differences.push(...lossDifferences(fixture.expected.losses, losses, fixture.expected.lossesComplete === true))
    return differences
  } catch (error) {
    if (isInputRefusal(error) && fixture.expected.refusal === 'import-input-invalid') return []
    if (error instanceof CarveRenderError && fixture.expected.refusal === 'render-loss') {
      return lossDifferences(fixture.expected.losses, error.diagnostics.filter(diagnostic => diagnostic.channel !== 'import-assessment'), fixture.expected.lossesComplete === true)
    }
    return [`refusal ${error instanceof Error ? error.name : String(error)}`]
  }
}

const holdsOf = (ids: Iterable<string>, fix: string): Holds => new Map([...ids].map(id => [id, fix]))

const allFixtures = Object.entries(manifest).flatMap(([format, group]) => group.files.flatMap(file => {
  const fixtureFile = readJson<FixtureFile>(join(root, file))
  return fixtureFile.cases.map(fixture => ({ format, from: group.from ?? format as Format, fixture }))
}))

describe('shared import fixtures at the pinned spec commit', () => {
  for (const [format, group] of Object.entries(manifest)) {
    it(`runs every ${format} case and ratchets its expected failures`, () => {
      const cases = group.files.flatMap(file => {
        const fixtureFile = readJson<FixtureFile>(join(root, file))
        expect(fixtureFile.format).toBe(format)
        return fixtureFile.cases.map(fixture => {
          const corrected = correctedExpectations.get(fixture.id)
          return corrected === undefined ? withRespelledFragment(withTightOuterList(fixture))
            : { ...fixture, expected: { ...fixture.expected, ...corrected } }
        })
      })
      expect(new Set(cases.map(fixture => fixture.id)).size).toBe(cases.length)
      const failures = cases.map(fixture => ({ id: fixture.id, differences: mismatches(fixture, group.from ?? format as Format) }))
        .filter(result => result.differences.length > 0 && !supersededImportCases.has(result.id))
      const actual = failures.map(result => result.id).sort()
      expect(actual, JSON.stringify(failures, null, 2))
        .toEqual(group.expectedFails.js.filter(id => !resolvedImportCases.has(id)).sort())
    })
  }
})

// carve-js#6483: every override above is a hold, and a hold the pinned fixtures no longer need fails (scripts/holds.ts).
describe('the overrides of the pinned import fixtures are not stale', () => {
  it('names only resolved cases that a pinned expected-failure list still holds', () => {
    const pinned = new Set(Object.values(manifest).flatMap(group => group.expectedFails.js))
    expect([...resolvedImportCases].filter(id => !pinned.has(id))).toEqual([])
  })

  it('names only superseded cases that still fail their pinned expectation', () => {
    const results = allFixtures.filter(entry => supersededImportCases.has(entry.fixture.id))
      .map(entry => [entry.fixture.id, mismatches(entry.fixture, entry.from).join(', ') || null] as const)
    expect(judgeHolds(results, holdsOf(supersededImportCases, 'carve#8042 labels ruling')).stale).toEqual([])
  })

  it('replaces only pinned expectations that the engine fails', () => {
    const overridden = new Set([...correctedExpectations.keys(), ...respelledFragments.keys(), ...tightOuterList.keys()])
    const results = allFixtures.filter(entry => overridden.has(entry.fixture.id))
      .map(entry => [entry.fixture.id, mismatches(entry.fixture, entry.from).join(', ') || null] as const)
    expect(judgeHolds(results, holdsOf(overridden, 'a ruling past the spec pin')).stale).toEqual([])
  })
})
