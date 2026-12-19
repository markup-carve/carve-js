import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { DocumentNode, ExtensionDefinition, SourceLayout } from '../../src/index.ts'
import * as standard from '../../public/extensions.ts'
import { DATA, hexBytes } from '../corpus.ts'

interface Settings {
  extensions?: string[]
  normalize?: boolean
  alignTables?: boolean
}

interface Entry {
  id: string
  kind?: string
  input?: string
  inputBytes?: string
  tree?: DocumentNode
  layout?: SourceLayout
  options?: Settings
  files?: object
  expected: { carve?: string, refusal?: object }
}

type Source = { input: string } | { tree: DocumentNode, layout?: SourceLayout }
export type Sample = Source & { group: string, id: string, options?: Settings }

// Presets carry engine-local identities. Each build must supply its own registrations.
export function presets(api: typeof standard = standard): ReadonlyMap<string, readonly ExtensionDefinition[]> {
  return new Map<string, readonly ExtensionDefinition[]>([
    ['carve.tabs', api.tabs().extensions], ['carve.details', [api.detailsExtension]],
    ['carve.spoilerBlock', [api.spoilerBlockExtension]], ['carve.mathBlock', api.mathBlock().extensions],
    ['carve.fencedRender.mermaid', api.mermaid().extensions],
  ])
}

export function extensionsFor(registry: ReturnType<typeof presets>, settings?: Settings): ExtensionDefinition[] {
  return (settings?.extensions ?? []).flatMap(name => {
    const definitions = registry.get(name)
    if (!definitions) throw new Error(`No preset for ${name}`)
    return definitions
  })
}

function* sourceSamples(group: string, row: Entry, input: string): Generator<Sample> {
  const { id, kind, options } = row
  if (kind === 'format' && row.expected.refusal && options) {
    // Count the negative API test separately so its source also reaches both writers.
    yield { group: 'Rejected options', id, input, options }
    yield { group, id, input }
    return
  }
  // Only writer options belong to the formatter. Other surfaces contribute their Carve source.
  const settings = (kind === 'format' || kind === 'write') && options ? { options } : {}
  yield { group, id, input, ...settings }
}

function* conformance(group: string, rows: Entry[]): Generator<Sample> {
  for (const row of rows) {
    const { id, input, inputBytes, tree, layout, kind, options } = row
    if (kind === 'write' && tree) {
      yield { group: 'Supplied trees', id, tree, ...layout && { layout }, ...options && { options } }
    } else if (typeof input === 'string') {
      yield* sourceSamples(group, row, input)
    } else if (inputBytes) {
      yield { group, id, input: new TextDecoder().decode(hexBytes(inputBytes)) }
    } else if (kind === 'import' && row.expected.carve !== undefined) {
      yield { group: group + ' import results', id, input: row.expected.carve }
    }
  }
}

function* sweep(): Generator<Sample> {
  const path = join(DATA, '../spec/tests/sweep-corpus/corpus.jsonl.gz')
  const rows = gunzipSync(readFileSync(path)).toString().trimEnd().split('\n')
  for (const line of rows) {
    const { kind, id, input, expected, options } = JSON.parse(line) as Entry
    // Foreign input belongs to the importer. Feed the frozen Carve result to both writers.
    const source = kind === 'import' ? expected.carve : input
    if (typeof source !== 'string') throw new Error(`Missing frozen source for ${id}`)
    const group = kind === 'import' ? 'Frozen import results' : kind === 'export' ? 'Frozen export sources' : 'Frozen format'
    yield { group, id, input: source, ...kind === 'format' && options && { options } }
  }
}

function* fuzz(rows: Entry[]): Generator<Sample> {
  // The unmutated spec/scripts/fuzz-nightly.mjs pool, including its trailing LF normalization.
  for (const { id, input, files, options } of rows) {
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
  const { cases } = JSON.parse(read('clause-cases.json')) as { cases: Entry[] }
  const { examples } = JSON.parse(read('examples.json')) as { examples: Entry[] }
  yield* conformance('Clauses', cases)
  yield* conformance('Examples', examples)
  yield* fuzz([...examples, ...cases])
  yield* sweep()
}
