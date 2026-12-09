import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { describe, expect, it } from 'vitest'
import { importDocument, ImportInputError, ImportLimitError, type ImportOptions, type Format } from '../import/src/index.ts'
import { importDocument as importHtmlDocument, type ImportOptions as HtmlImportOptions } from '../public/import.ts'
import { CarveRenderError, encodeTree } from '../src/index.ts'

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
const resolvedImportCases = new Set([
  'ticket-carve-7705-image-size', 'ticket-carve-7705-list-start', 'ticket-carve-7705-spoiler-title',
  'ticket-carve-7706-list', 'ticket-carve-7706-row', 'ticket-carve-7706-table',
  'ticket-carve-7475', 'ticket-carve-7602',
  'ticket-carve-7573',
  'ticket-carve-rs-5414', 'ticket-carve-rs-5381',
  'ticket-carve-7548',
  'ticket-carve-7876-strong-closer', 'ticket-carve-7876-emphasis-strong', 'ticket-carve-7876-emphasis-strong-lines',
  'ticket-carve-7876-tag-brace', 'ticket-carve-7876-tag-brace-lines', 'ticket-carve-7876-content-brace',
  'ticket-carve-7876-strong-slash', 'ticket-carve-7876-brace-strong',
  'ticket-carve-js-6131', 'ticket-carve-js-6164',
  'ticket-carve-js-6094', 'ticket-carve-js-6094-lazy-table',
  'ticket-carve-js-6147',
])
// Pinned cases whose expected output a later ruling replaced (carve-js#6356); the next pin renames and updates them.
const supersededImportCases = new Set([
  'test-djot-0ce3f4ccf0', 'test-djot-19e754b42e', 'test-djot-2114437b43', 'test-djot-265ff6a075', 'test-djot-467751025a',
  'test-djot-54133634c0', 'test-djot-7f0145168c', 'test-djot-a512fb4b3f', 'test-djot-ed94dd8faf', 'ticket-carve-php-6594',
])
// Ruled expectations that correct a pinned fixture (markup-carve/carve#7759, #7762, #7764), until the spec pin moves past them.
const correctedExpectations: ReadonlyMap<string, Partial<Fixture['expected']>> = new Map([
  ['test-commonmark-b60e13ef95', {
    tree: {
      astVersion: '3.0',
      type: 'document',
      children: [
        { type: 'paragraph', children: [{ type: 'text', value: 'x ' }, { type: 'raw_inline', format: 'html', value: '<!--carve-hub-raw-0-->' }] },
        { type: 'raw_block', format: 'html', value: '<div>y</div>\n' },
      ],
    },
    carve: 'x `<!--carve-hub-raw-0-->`{=html}\n\n```=html\n<div>y</div>\n```\n',
    losses: [],
  }],
  ['ticket-carve-js-6190', { losses: [] }],
  ['test-djot-92ab2ea142', { losses: [] }],
  ['test-djot-9e7d7f9cca', {
    tree: {
      astVersion: '3.0',
      type: 'document',
      children: [{ type: 'block_quote', children: [{
        type: 'list', marker: { char: '-', kind: 'bullet' }, spacing: 'tight', children: [{ type: 'list_item', children: [{
          type: 'paragraph',
          children: [{ type: 'text', value: '{% x' }, { type: 'soft_break' }, { type: 'text', value: '> y %}' }],
        }] }],
      }] }],
    },
    carve: '> - \\{% x\n>   > y %}\n',
    losses: [],
  }],
  // carve-js#6397 (auto-ruled): a comment that opens a one-item list leaves the paragraph, as with sibling items.
  ['test-gfm-26bf1c9a4c', {
    tree: {
      astVersion: '3.0',
      type: 'document',
      children: [{
        type: 'list', marker: { char: '-', kind: 'bullet' }, spacing: 'tight', children: [{ type: 'list_item', children: [
          { type: 'comment', form: 'line', value: 'x' },
          { type: 'paragraph', children: [{ type: 'text', value: 'b' }] },
        ] }],
      }],
    },
    carve: '- %% x\n\n  b\n',
    losses: [],
  }],
  // carve#7853 (auto-ruled): a block tag in a cell stays a block; the writer reports the cell it cannot spell.
  ['test-bbcode-92383c6739', {
    tree: {
      astVersion: '3.0',
      type: 'document',
      children: [{
        type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body', children: [{ type: 'table_row', children: [{
          type: 'table_cell', header: false, children: [{ type: 'code_block', value: 'x\n' }],
        }] }] }],
      }],
    },
    carve: '| x |\n',
    losses: [{ code: 'structure-unspellable', path: '/children/0/children/0/children/0/children/0' }],
  }],
])

// carve#7815: djot.js 0.3.2 reads these outer lists tight; the next spec pin renames the cases to ticket-carve-7815-*.
const tightOuterList: ReadonlyMap<string, string> = new Map([
  ['test-djot-3a52bad6ca', '- a\n- - s\n- b\n'],
  ['test-djot-46a26e0355', '- a\n- . s\n- b\n'],
  ['test-djot-50b4547290', '- a\n- - s\n- b\n'],
  ['test-djot-b2606f0f5a', '- a\n- - s\n\n  p\n- b\n'],
])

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
    if (fixture.expected.carve !== undefined && result.source !== fixture.expected.carve) differences.push('carve')
    differences.push(...lossDifferences(fixture.expected.losses, result.diagnostics.filter(diagnostic => diagnostic.channel !== 'import-assessment'),
      fixture.expected.lossesComplete === true))
    return differences
  } catch (error) {
    if (isInputRefusal(error) && fixture.expected.refusal === 'import-input-invalid') return []
    if (error instanceof CarveRenderError && fixture.expected.refusal === 'render-loss') {
      return lossDifferences(fixture.expected.losses, error.diagnostics.filter(diagnostic => diagnostic.channel !== 'import-assessment'), fixture.expected.lossesComplete === true)
    }
    return [`refusal ${error instanceof Error ? error.name : String(error)}`]
  }
}

describe('shared import fixtures at the pinned spec commit', () => {
  for (const [format, group] of Object.entries(manifest)) {
    it(`runs every ${format} case and ratchets its expected failures`, () => {
      const cases = group.files.flatMap(file => {
        const fixtureFile = readJson<FixtureFile>(join(root, file))
        expect(fixtureFile.format).toBe(format)
        return fixtureFile.cases.map(fixture => {
          const corrected = correctedExpectations.get(fixture.id)
          return corrected === undefined ? withTightOuterList(fixture) : { ...fixture, expected: { ...fixture.expected, ...corrected } }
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
