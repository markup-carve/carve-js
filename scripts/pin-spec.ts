// Copies the conformance corpus, the tree fixtures and every data file this engine keeps a copy of from a
// checkout of the specification, and records the commit they come from in data/spec-pin.json.
//   node scripts/pin-spec.ts <path to a checkout of markup-carve/carve>
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isMain } from './is-main.mjs'
import { clauseCaseFiles } from './clause-cases.ts'
import { writePackageInfo } from './generate-package-info.ts'

const NEW_DATA = [
  'ast-results.json', 'ast-schema.json', 'cli.json', 'extensions.json', 'includes.json', 'layout-schema.json', 'node-slots.json',
  'render-view-schema.json',
  'writer-repairs.json',
  'typography-locales.json',
  'unicode-categories.json',
]
const SCHEMAS = ['carve-source.schema.json', 'carve-style.schema.json', 'carve-annotation.schema.json',
  'carve-range.schema.json', 'typography-locales.schema.json']
/** The directories of `spec/0.2` that are copied whole, each to the directory of the same name under `data/`. */
export const CORPUS_DIRECTORIES = ['conformance', 'trees']

function copyJson(from: string, to: string): number {
  mkdirSync(to, { recursive: true })
  const names = readdirSync(from).filter((name) => name.endsWith('.json'))
  for (const name of names) copyFileSync(join(from, name), join(to, name))
  return names.length
}

/** The clause case files of a specification; throws when it has none. */
function sourceCaseFiles(from: string): string[] {
  const files = clauseCaseFiles(from)
  if (files.length === 0 || !existsSync(join(from, files[0]!))) throw new Error(`no clause cases in ${from}`)
  return files
}

/** Copies the split clause cases. The layout and the files `to` held before go, or its readers would keep them. */
export function copyClauseCases(from: string, to: string): number {
  const files = sourceCaseFiles(from)
  const split = files[0] !== 'clause-cases.json'
  rmSync(join(to, 'clause-cases'), { recursive: true, force: true })
  if (!split) return 0
  rmSync(join(to, 'clause-cases.json'), { force: true })
  mkdirSync(join(to, 'clause-cases'), { recursive: true })
  for (const file of files) copyFileSync(join(from, file), join(to, file))
  return files.length
}

if (isMain(import.meta.url)) {
  const checkout = process.argv[2]
  if (checkout === undefined) throw new Error('usage: pin-spec.ts <path to a checkout of markup-carve/carve>')
  const spec = join(checkout, 'spec/0.2')
  const data = join(import.meta.dirname, '../data')
  // Refuses a checkout without cases before anything is written.
  sourceCaseFiles(join(spec, 'conformance'))
  let count = 0
  for (const directory of CORPUS_DIRECTORIES) count += copyJson(join(spec, directory), join(data, directory))
  // Last, because it removes the layout that is no longer used.
  count += copyClauseCases(join(spec, 'conformance'), join(data, 'conformance'))
  // The generated tables in src/ are written from these copies; run the generate scripts after a copy changes.
  const copies = [...new Set([...readdirSync(data), ...NEW_DATA])]
    .filter((name) => name.endsWith('.json') && existsSync(join(spec, 'data', name)))
  for (const name of copies) copyFileSync(join(spec, 'data', name), join(data, name))
  mkdirSync(join(data, 'schemas'), { recursive: true })
  for (const name of SCHEMAS) copyFileSync(join(spec, 'data/schemas', name), join(data, 'schemas', name))
  const commit = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  writeFileSync(join(data, 'spec-pin.json'), `${JSON.stringify({ repository: 'markup-carve/carve', commit }, null, 1)}\n`)
  writePackageInfo()
  console.log(`spec ${commit.slice(0, 8)}: ${count} corpus and tree files, ${copies.length + SCHEMAS.length} data files`)
}
