import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { isRecord } from '../../src/ast.ts'
import type { DocumentNode, ExtensionDefinition } from '../../src/index.ts'
import { sourceText } from '../../src/byte-source.ts'
import { type LayoutErrorReason, validateTree } from '../../public/index.ts'
import { extensionsValue } from '../../src/options.ts'
import * as standard from '../../public/extensions.ts'
import { readClauseCases } from '../clause-cases.ts'
import { DATA, hexBytes } from '../corpus.ts'

interface Settings {
  extensions?: string[]
  normalize?: boolean
  alignTables?: boolean
  check?: boolean
}

// The public reader receives the original sidecar, including negative validation fixtures.
type RawLayout = object
type LayoutRefusal = { error: 'CarveLayoutError', path: string, reason?: LayoutErrorReason }
type OptionRefusal = { error: 'CarveOptionError', path: string }
type WriteFixture = Row & { kind: 'write', tree: object, layout?: RawLayout,
  expected: { refusal?: LayoutRefusal | { error: 'CarveWriteError' } } }

interface RejectedOptions extends Settings {
  profile?: string
  headingShift?: number
}

interface Row {
  id: string
  files?: object
  options?: Settings
}

type SourceRow = Row & { input: string } & (
  | { kind: 'format', options: RejectedOptions, expected: { refusal?: OptionRefusal } }
  | { kind?: 'write' | 'render' | 'lint' | 'include' | 'parse' | 'layout' | 'position' | 'diff' | 'patch' | 'fingerprint' |
      'export' | 'view' | 'source-patch' | 'reversible-patch' }
)
type Entry = SourceRow
  | WriteFixture
  | Row & { kind: 'import', expected: { carve?: string } }
  | Row & { kind: 'position' | 'fingerprint', inputBytes: string }
  | Row & { kind: 'cli' | 'tree' | 'migrate' | 'render' | 'fingerprint' }

type FrozenRow = Row & ({ kind: 'import', expected: { carve: string } } | { kind: 'format' | 'export', input: string })

type Source = { input: string } | { tree: DocumentNode, layout?: RawLayout }
export type Sample = Source & { group: string, id: string, options?: Settings, refusal?: LayoutRefusal | OptionRefusal }

// Presets carry engine-local identities. Each build must supply its own registrations.
interface BaselinePresets {
  tabs(): object
  mathBlock(): object
  mermaid(): object
  detailsExtension: object
  spoilerBlockExtension: object
}

function isPresetModule(api: object): api is BaselinePresets {
  return 'tabs' in api && typeof api.tabs === 'function' && 'detailsExtension' in api && isRecord(api.detailsExtension) &&
    'spoilerBlockExtension' in api && isRecord(api.spoilerBlockExtension) &&
    'mathBlock' in api && typeof api.mathBlock === 'function' && 'mermaid' in api && typeof api.mermaid === 'function'
}

function registrations(bundle: object): readonly ExtensionDefinition[] {
  if (!isRecord(bundle)) throw new Error('Invalid baseline extension bundle')
  return extensionsValue(bundle['extensions'])
}

type Registry = ReadonlyMap<string, readonly ExtensionDefinition[]>

export function baselinePresets(api: object): Registry {
  if (!isPresetModule(api)) throw new Error('Baseline lacks standard extension presets')
  return registryFor(registrations(api.tabs()), extensionsValue([api.detailsExtension]),
    extensionsValue([api.spoilerBlockExtension]), registrations(api.mathBlock()), registrations(api.mermaid()))
}

export function presets(): Registry {
  return registryFor(standard.tabs().extensions, [standard.detailsExtension], [standard.spoilerBlockExtension],
    standard.mathBlock().extensions, standard.mermaid().extensions)
}

type Definitions = standard.ExtensionBundle['extensions']

function registryFor(tabs: Definitions, details: Definitions, spoiler: Definitions, math: Definitions, mermaid: Definitions): Registry {
  const registry = new Map<string, Definitions>([
    ['carve.tabs', tabs], ['carve.details', details], ['carve.spoilerBlock', spoiler],
    ['carve.mathBlock', math], ['carve.fencedRender.mermaid', mermaid],
  ])
  for (const [name, entries] of registry) {
    if (!entries.some(entry => entry.name === name)) throw new Error(`Missing registration for ${name}`)
  }
  return registry
}

export function extensionsFor(registry: ReturnType<typeof presets>, settings?: Settings): ExtensionDefinition[] {
  return (settings?.extensions ?? []).flatMap(name => {
    const definitions = registry.get(name)
    if (!definitions) throw new Error(`No preset for ${name}`)
    return definitions
  })
}

const settings = {
  type: 'object',
  properties: {
    extensions: { type: 'array', items: { type: 'string' } },
    normalize: { type: 'boolean' }, alignTables: { type: 'boolean' }, check: { type: 'boolean' },
  },
}
const expected = { type: 'object', properties: { carve: { type: 'string' } } }
const common = {
  id: { type: 'string', minLength: 1 }, options: settings, input: { type: 'string' }, files: { type: 'object' }, expected,
}
const validator = new Ajv2020()

const inputKinds = ['write', 'render', 'lint', 'include', 'parse', 'layout', 'position', 'diff', 'patch',
  'fingerprint', 'export', 'view', 'source-patch', 'reversible-patch', 'format']
const formatRefusal = {
  type: 'object', required: ['error', 'path'], properties: { error: { const: 'CarveOptionError' }, path: { type: 'string' } },
}
const reasons = ['entry-order', 'invalid-encoding', 'invalid-range', 'invalid-record', 'invalid-wraps',
  'tree-mismatch', 'unpaired-raw', 'unsupported-version'] satisfies LayoutErrorReason[]
const treeVariant = {
  required: ['kind', 'tree'], properties: {
    kind: { enum: ['write', 'render', 'tree', 'migrate'] }, input: false, inputBytes: false,
  },
  if: { properties: { kind: { const: 'write' } } },
  then: { properties: {
    options: { type: 'object', additionalProperties: false, properties: {
      extensions: settings.properties.extensions, alignTables: settings.properties.alignTables, check: settings.properties.check,
    } },
    expected: { type: 'object', properties: { refusal: {
    type: 'object', required: ['error'], oneOf: [
      { properties: { error: { const: 'CarveWriteError' } } },
      { required: ['path'], properties: { error: { const: 'CarveLayoutError' }, path: { type: 'string' }, reason: { enum: reasons } } },
    ],
  } } } } },
}
const sourceVariant = {
  required: ['input'], properties: { kind: { enum: inputKinds }, tree: false, inputBytes: false, layout: false },
  if: { required: ['kind'], properties: { kind: { const: 'format' } } },
  then: { properties: {
    expected: { type: 'object', properties: { refusal: formatRefusal } },
    options: { type: 'object', properties: { profile: { type: 'string' }, headingShift: { type: 'number' } } },
  } },
}

// Select the source before giving the tree and layout to the public validators. The
// negative fixtures must reach both writers unchanged, including malformed sidecars.
const entries = validator.compile<Entry[]>({
  type: 'array', items: {
    type: 'object', required: ['id', 'expected', 'options'],
    properties: {
      ...common, tree: { type: 'object' }, layout: { type: 'object' },
      inputBytes: { type: 'string', pattern: '^[a-fA-F0-9]{2}( [a-fA-F0-9]{2})*$' },
    },
    oneOf: [
      sourceVariant,
      treeVariant,
      { required: ['kind', 'inputBytes'], properties: {
        kind: { enum: ['position', 'fingerprint'] }, input: false, tree: false, layout: false,
      } },
      { required: ['kind'], properties: {
        kind: { enum: ['import', 'cli', 'tree', 'fingerprint'] }, input: false, tree: false, inputBytes: false, layout: false,
      } },
    ],
  },
})
const frozen = validator.compile<FrozenRow>({
  type: 'object', required: ['id', 'kind'], properties: common,
  oneOf: [
    { required: ['expected'], properties: {
      kind: { const: 'import' }, expected: { type: 'object', required: ['carve'] },
    } },
    { required: ['input'], properties: { kind: { enum: ['format', 'export'] } } },
  ],
})

export function frozenRow(line: string): FrozenRow {
  const row = JSON.parse(line) as object
  if (!frozen(row)) throw new Error(validator.errorsText(frozen.errors))
  return row
}

export function conformanceRows(data: string, key: 'cases' | 'examples'): Entry[] {
  const pack = JSON.parse(data) as object
  if (!isRecord(pack) || !entries(pack[key])) throw new Error(`Invalid ${key}: ${validator.errorsText(entries.errors)}`)
  return pack[key]
}

function* sourceSamples(group: string, row: SourceRow): Generator<Sample> {
  const { id, kind, options, input } = row
  if (kind === 'format' && row.expected.refusal && options) {
    // Count the negative API test separately so its source also reaches both writers.
    yield { group: 'Rejected options', id, input, options, refusal: row.expected.refusal }
    yield { group, id, input }
    return
  }
  // Only writer options belong to the formatter. Other surfaces contribute their Carve source.
  const settings = (kind === 'format' || kind === 'write') && options ? { options } : {}
  yield { group, id, input, ...settings }
}

function treeSample(row: WriteFixture, registry: ReturnType<typeof presets>): Sample {
  const { id, tree, layout, options, expected } = row
  validateTree(tree, { extensions: extensionsFor(registry, options) })
  // writeWithDiagnostics returns the spelling for a CarveWriteError fixture.
  const refusal = expected.refusal?.error === 'CarveLayoutError' ? expected.refusal : undefined
  return { group: 'Supplied trees', id, tree, ...layout && { layout }, ...options && { options }, ...refusal && { refusal } }
}

export function* conformance(group: string, rows: Entry[]): Generator<Sample> {
  const registry = presets()
  for (const row of rows) {
    const { id, kind } = row
    if ('input' in row && typeof row.input === 'string') {
      yield* sourceSamples(group, row)
    } else if (kind === 'write' && 'tree' in row && row.tree) {
      yield treeSample(row, registry)
    } else if ('inputBytes' in row) {
      yield { group, id, input: sourceText(hexBytes(row.inputBytes)).text }
    } else if (kind === 'import') {
      if (row.expected.carve !== undefined) yield { group: group + ' import results', id, input: row.expected.carve }
    } else if (!['tree', 'cli', 'migrate', 'render', 'fingerprint'].includes(kind ?? '')) {
      throw new Error(`Missing source or tree for ${id}`)
    }
  }
}

function* sweep(): Generator<Sample> {
  const path = join(DATA, '../spec/tests/sweep-corpus/corpus.jsonl.gz')
  const rows = gunzipSync(readFileSync(path)).toString().trimEnd().split('\n')
  for (const line of rows) {
    const row = frozenRow(line)
    const { kind, id, options } = row
    // Foreign input belongs to the importer. Feed the frozen Carve result to both writers.
    const source = row.kind === 'import' ? row.expected.carve : row.input
    const group = kind === 'import' ? 'Frozen import results' : kind === 'export' ? 'Frozen export sources' : 'Frozen format'
    yield { group, id, input: source, ...kind === 'format' && options && { options } }
  }
}

function* fuzz(rows: Entry[]): Generator<Sample> {
  // The unmutated spec/scripts/fuzz-nightly.mjs pool, including its trailing LF normalization.
  for (const row of rows) {
    if (!('input' in row)) continue
    const { id, input, files, options } = row
    if (typeof input !== 'string' || files || options?.extensions || input.length > 1500 || !input.trim()) continue
    yield { group: 'Nightly seeds', id, input: input.endsWith('\n') ? input : input + '\n' }
  }
  // The remaining documents of proptest/generate.ts loadCorpus(). Its spec rows are already above.
  for (const base of ['test/fixtures', 'proptest/corpus']) {
    const dir = join(DATA, '..', base)
    for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()) {
      if (file.endsWith('.crv')) yield { group: 'JS seeds', id: join(base, file), input: readFileSync(join(dir, file), 'utf8') }
    }
  }
}

export function* samples(): Generator<Sample> {
  const read = (file: string): string => readFileSync(join(DATA, 'conformance', file), 'utf8')
  const cases = conformanceRows(JSON.stringify({ cases: readClauseCases() }), 'cases')
  const examples = conformanceRows(read('examples.json'), 'examples')
  yield* conformance('Clauses', cases)
  yield* conformance('Examples', examples)
  yield* fuzz([...examples, ...cases])
  yield* sweep()
}
