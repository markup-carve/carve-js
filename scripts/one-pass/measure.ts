// Run from the repository root with Node 26 and an initialized spec submodule.
// node scripts/one-pass/measure.ts ../main/dist/index.js > _measurement.json
// Build the baseline in its own checkout with npm ci. An off-path difference fails the run.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { DIAGNOSTIC_CODES } from '../../src/diagnostic-codes.ts'
import * as current from '../../public/index.ts'
import { validateLayout, type Diagnostic, type DocumentNode, type FormatOptions, type WriteOptions } from '../../src/index.ts'
import { writerHasLoss } from '../../src/write.ts'
import { baselinePresets, extensionsFor, presets, type Sample, samples } from './inputs.ts'
import { onePass } from './writer.ts'

// A dynamically loaded build is only a pair of callable exports until its results pass validation.
type Engine = Pick<typeof current, 'formatWithDiagnostics' | 'writeWithDiagnostics'>
interface BaselineExports {
  formatWithDiagnostics(source: string, options: FormatOptions): object
  writeWithDiagnostics(tree: Parameters<Engine['writeWithDiagnostics']>[0], options: current.WriteOptions): object
}

const range = {
  type: 'object', required: ['startOffset', 'endOffset'],
  properties: { startOffset: { type: 'integer', minimum: 0 }, endOffset: { type: 'integer', minimum: 0 } },
}
const diagnostic = {
  type: 'object', required: ['code', 'severity', 'channel', 'message'],
  properties: {
    code: { enum: DIAGNOSTIC_CODES }, severity: { enum: ['error', 'warning', 'hint', 'info'] },
    channel: { enum: ['parse', 'render-loss', 'lint', 'import-assessment'] },
    message: { type: 'string' }, path: { type: 'string' }, file: { type: 'string' }, range,
    includedBy: { type: 'array', items: { type: 'object', required: ['range'], properties: { file: { type: 'string' }, range } } },
  },
}
const output = new Ajv2020().compile<current.WriteOutput>({
  type: 'object', required: ['source', 'diagnostics'],
  properties: { source: { type: 'string' }, diagnostics: { type: 'array', items: diagnostic } },
})

type Result = { source: string, loss: boolean, diagnostics: readonly Diagnostic[] }
  | { refusal: string, path: string, reason: string, message: string }

function isEngine(api: object): api is BaselineExports {
  return 'formatWithDiagnostics' in api && typeof api.formatWithDiagnostics === 'function' &&
    'writeWithDiagnostics' in api && typeof api.writeWithDiagnostics === 'function'
}

function checkedResult(result: object): current.WriteOutput {
  if (!output(result)) throw new Error(`Invalid writer result: ${JSON.stringify(output.errors)}`)
  return result
}

export function baselineEngine(api: object): Engine {
  if (!isEngine(api)) throw new Error('Baseline lacks writer methods')
  return {
    formatWithDiagnostics: (input, options = {}) => checkedResult(api.formatWithDiagnostics(input, options)),
    writeWithDiagnostics: (tree, options = {}) => checkedResult(api.writeWithDiagnostics(tree, options)),
  }
}

function publicOptions(sample: Extract<Sample, { tree: DocumentNode }>, options: FormatOptions): current.WriteOptions {
  const write: current.WriteOptions = { extensions: options.extensions ?? [], alignTables: options.alignTables === true }
  if (sample.options?.check !== undefined) write.check = sample.options.check
  if (!sample.layout) return write
  try {
    return { ...write, layout: validateLayout(sample.layout, sample.tree) }
  } catch (error) {
    if (!(error instanceof current.CarveLayoutError)) throw error
    // Deliberately malformed fixtures must reach both public validators unchanged.
    return { ...write, layout: sample.layout } as current.WriteOptions
  }
}

export function rounds(api: Engine, sample: Sample, options: FormatOptions): Result {
  try {
    const result = 'input' in sample
      ? api.formatWithDiagnostics(sample.input, options)
      : api.writeWithDiagnostics(sample.tree, publicOptions(sample, options))
    return { ...result, loss: writerHasLoss(result.diagnostics) }
  } catch (error) {
    if (!(error instanceof Error) || !['CarveOptionError', 'CarveLayoutError', 'CarveTreeError'].includes(error.name)) throw error
    if (!('path' in error) || typeof error.path !== 'string' || !('reason' in error) || typeof error.reason !== 'string') throw error
    return { refusal: error.name, path: error.path, reason: error.reason, message: error.message }
  }
}

function original(sample: Sample, options: FormatOptions): { tree: DocumentNode, write: WriteOptions } {
  if ('tree' in sample) {
    const layout = sample.layout && validateLayout(sample.layout, sample.tree)
    return { tree: sample.tree, write: { ...options, ...layout && { layout } } }
  }
  const { tree, layout } = current.parseWithLayout(sample.input, { extensions: options.extensions ?? [] })
  return { tree, write: { ...options, ...!options.normalize && { layout } } }
}

export function checkRefusal(sample: Sample, result: Result): void {
  if ('refusal' in result) {
    if (sample.refusal?.error !== result.refusal || sample.refusal.path !== result.path ||
      (sample.refusal.error === 'CarveLayoutError' && sample.refusal.reason !== undefined && sample.refusal.reason !== result.reason)) {
      throw new Error(`Unexpected ${result.refusal} at ${result.path}: ${result.message}`)
    }
  } else if (sample.refusal) throw new Error(`Expected ${sample.refusal.error} at ${sample.refusal.path}`)
}

function counts() {
  return { inputs: 0, offChanged: 0, refused: 0, losses: 0, different: 0, sameTree: 0, changedTree: 0,
    bothChangedTree: 0, identicalChangedTree: 0, backslashOnly: 0, backslashOnlySameTree: 0 }
}

// The first changed position gives a reproducible grouping even when one input has several differences.
export function family(rounds: string, direct: string): string {
  let at = 0
  while (at < rounds.length && rounds[at] === direct[at]) at++
  const escaped = rounds[at] === '\\' ? rounds : direct[at] === '\\' ? direct : null
  if (escaped === null) {
    return /[{}*/]/u.test((rounds[at] ?? '') + (direct[at] ?? '')) ? 'Span or brace spelling' : 'Layout or source spelling'
  }
  return escapeFamily(escaped, at)
}

function escapeFamily(escaped: string, at: number): string {
  const unit = escaped[at + 1] ?? ''
  if (at === 0 || escaped[at - 1] === '\n') return 'Line start'
  if ('[]'.includes(unit)) return 'Bracket or label'
  if ('{}*/_~^,'.includes(unit)) return 'Delimiter or brace'
  if ('!@#$:%'.includes(unit)) return 'Sigil or comment'
  if ('<>'.includes(unit)) return 'Angle or comparison'
  if (unit === '`') return 'Code run'
  return 'Punctuation or backslash'
}

class Comparison {
  readonly groups = new Map<string, ReturnType<typeof counts>>()
  readonly differences: { sample: Sample, rounds: string, direct: string, cause: string,
    sameTree: boolean, roundsSameTree: boolean, loss: boolean, backslashOnly: boolean }[] = []
  readonly offDifferences: { id: string, group: string, before: Result, after: Result }[] = []
  private readonly base: Engine

  private readonly headRegistry = presets()
  private readonly baseRegistry: ReturnType<typeof presets>

  constructor(base: Engine, registry: ReturnType<typeof presets>) {
    this.base = base
    this.baseRegistry = registry
  }

  add(sample: Sample): void {
    const { group, id } = sample
    const tally = this.groups.get(group) ?? counts()
    this.groups.set(group, tally)
    tally.inputs++
    const options = { ...sample.options, extensions: extensionsFor(this.headRegistry, sample.options) }
    const before = rounds(this.base, sample, { ...options, extensions: extensionsFor(this.baseRegistry, sample.options) })
    const after = rounds(current, sample, options)
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      tally.offChanged++
      this.offDifferences.push({ id, group, before, after })
    }
    checkRefusal(sample, after)
    if ('refusal' in after) {
      tally.refused++
      return
    }
    if (after.loss) tally.losses++
    const { tree, write } = original(sample, options)
    const direct = onePass(structuredClone(tree), write)
    const read = (source: string) => current.treesEqual(tree, current.parse(source, { extensions: options.extensions }))
    const sameTree = read(direct)
    if (direct === after.source) {
      if (!sameTree) tally.identicalChangedTree++
      return
    }
    const roundsSameTree = read(after.source)
    const backslashOnly = direct.replaceAll('\\', '') === after.source.replaceAll('\\', '')
    if (backslashOnly) {
      tally.backslashOnly++
      if (sameTree) tally.backslashOnlySameTree++
    }
    tally.different++
    if (sameTree) tally.sameTree++
    else {
      tally.changedTree++
      if (!roundsSameTree) tally.bothChangedTree++
    }
    this.differences.push({ sample, rounds: after.source, direct, cause: family(after.source, direct),
      sameTree, roundsSameTree, backslashOnly, loss: after.loss })
  }
}

async function main(): Promise<void> {
  const base = process.argv[2]
  if (!base) throw new Error('Supply the path to the separately built baseline dist/index.js')
  const url = pathToFileURL(resolve(base))
  const registry = await import(new URL('extensions.js', url).href) as object
  const api = await import(url.href) as object
  const comparison = new Comparison(baselineEngine(api), baselinePresets(registry))
  const only = process.argv.slice(3)
  for (const sample of samples()) {
    if (only.length > 0 && !only.includes(sample.group)) continue
    try { comparison.add(sample) } catch (cause) { throw new Error(`${sample.group} ${sample.id}`, { cause }) }
  }
  const { groups, offDifferences, differences } = comparison
  const missing = only.filter(group => !groups.has(group))
  if (missing.length > 0) throw new Error(`No matching samples for ${missing.join(', ')}`)
  if (groups.size === 0) throw new Error('No matching samples')
  console.error(Object.fromEntries(groups))
  console.log(JSON.stringify({ groups: Object.fromEntries(groups), offDifferences, differences }))
  if (offDifferences.length > 0) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
