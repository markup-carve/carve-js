import { type RuleId } from './catalog.ts'
import { columnOf } from '../src/layout-lines.ts'
import { type ModelAttribute, attributeRecords } from './data-attributes.ts'
import { buildModel, DataWalk, type LineModel, linePaths, type ModelBlock, type ModelInline, type ModelLine, type Walked } from './data-model.ts'
import { DATA_RULES, type DataRule, useRecords, VERBATIM_LEAVES } from './data-tables.ts'
import { type LintContext } from './types.ts'
import { type Node } from '../src/ast.ts'

type LineRun = (self: ModelLine, path: string, context: LintContext) => void
type BlockRun = (self: ModelBlock, path: string, context: LintContext) => void
type InlineRun = (self: ModelInline, path: string, context: LintContext) => void
type AttributeRun = (self: ModelAttribute, path: string, context: LintContext) => void

/** The ids of the catalog rows that `data/lint-model.json` states as data. */
export const DATA_RULE_IDS: ReadonlySet<string> = new Set(DATA_RULES.map((rule) => rule.id))

interface Active {
  lines: DataRule[]
  blocks: DataRule[]
  inline: Map<string, InlineRun[]>
  attributes: DataRule[]
  /** The attribute record kinds the attribute rules can match, or every kind. */
  kinds: Set<string>
  allKinds: boolean
  /** The attribute rules per owner type, in catalog order. */
  byOwner: Map<string, AttributeRun[]>
  /** The block and inline types that lookups read, whose records are made with or without a rule of their own. */
  needBlocks: Set<string>
  needInline: Set<string>
  /** The line rules per leaf and the block rules per type and parent type, in catalog order. */
  byLeaf: Map<string, LineRun[]>
  byBlock: Map<string, Map<string, BlockRun[]>>
  /** The inline types the walk records, made once per rule set. */
  walkTypes?: ReadonlySet<string>
}

const push = <T>(map: Map<string, T[]>, key: string, value: T): void => {
  const list = map.get(key)
  if (list === undefined) map.set(key, [value])
  else list.push(value)
}

function addRule(out: Active, rule: DataRule): void {
  for (const type of rule.needs.block) out.needBlocks.add(type)
  for (const type of rule.needs.inline) out.needInline.add(type)
  if (rule.id === 'inline-attribute-as-text') out.needInline.add('snippet_use')
  if (rule.over === 'line') out.lines.push(rule)
  else if (rule.over === 'inline') for (const type of rule.types ?? []) push(out.inline, type, rule.run)
  else if (rule.over === 'attribute') {
    out.attributes.push(rule)
    if (rule.only === undefined) out.allKinds = true
    else for (const kind of rule.only) out.kinds.add(kind)
  }
  else out.blocks.push(rule)
}

const activeCache = new Map<string, Active>()
let defaultRules: Active | undefined

function activeRules(active: (id: RuleId) => boolean, defaults: boolean): Active {
  if (defaults && defaultRules !== undefined) return defaultRules
  const on = DATA_RULES.map((rule) => active(rule.id))
  const key = on.map((value) => (value ? '1' : '0')).join('')
  let out = activeCache.get(key)
  if (out === undefined) {
    out = { lines: [], blocks: [], inline: new Map(), attributes: [], kinds: new Set(), allKinds: false,
      byOwner: new Map(), needBlocks: new Set(), needInline: new Set(),
      byLeaf: new Map(), byBlock: new Map() }
    for (const [index, rule] of DATA_RULES.entries()) if (on[index]) addRule(out, rule)
    activeCache.set(key, out)
  }
  if (defaults) defaultRules = out
  return out
}

function lineRuns(rules: Active, leaf: string): LineRun[] {
  let runs = rules.byLeaf.get(leaf)
  if (runs !== undefined) return runs
  const verbatim = VERBATIM_LEAVES.has(leaf)
  runs = []
  for (const rule of rules.lines) {
    if (rule.over !== 'line' || (verbatim && !rule.verbatim.has(leaf)) || rule.only?.has(leaf) === false) continue
    runs.push(rule.run)
  }
  rules.byLeaf.set(leaf, runs)
  return runs
}

function blockRuns(rules: Active, type: string, parent: string): BlockRun[] {
  let byParent = rules.byBlock.get(type)
  if (byParent === undefined) rules.byBlock.set(type, byParent = new Map<string, BlockRun[]>())
  let runs = byParent.get(parent)
  if (runs !== undefined) return runs
  runs = []
  for (const rule of rules.blocks) {
    if (rule.over !== 'block' || rule.types?.includes(type) === false || rule.only?.has(parent) === false) continue
    runs.push(rule.run)
  }
  byParent.set(parent, runs)
  return runs
}

function ownerRuns(rules: Active, type: string): AttributeRun[] {
  let runs = rules.byOwner.get(type)
  if (runs !== undefined) return runs
  runs = []
  for (const rule of rules.attributes) if (rule.over === 'attribute' && rule.types?.includes(type) !== false) runs.push(rule.run)
  rules.byOwner.set(type, runs)
  return runs
}

function runAttributes(walk: DataWalk, rules: Active, context: LintContext): void {
  let owner: ModelAttribute['owner'] | undefined
  let runs: AttributeRun[] = []
  for (const record of attributeRecords(walk.attributed, context, rules.allKinds ? undefined : rules.kinds)) {
    if (!selectedBlock(record.owner.path, context.localBlocks)) continue
    if (record.owner !== owner) runs = ownerRuns(rules, (owner = record.owner).type)
    for (const run of runs) run(record, owner.path, context)
  }
}

/** The catalog's raw-line rule also reaches a marked quote behind a list marker in the same item. */
function reportListQuoteFence(line: ModelLine, context: LintContext): void {
  if (!line.text.includes('::: >') || VERBATIM_LEAVES.has(line.leaf)) return
  const prev = line.prev
  if (prev === undefined || prev.quote_depth <= line.quote_depth || /^\s*>/.test(prev.text)) return
  const match = /^([ \t]*)(::: >[\s\S]*?)[ \t]*$/.exec(line.text)
  if (match === null) return
  const start = line.start + match[1]!.length
  const ownerColumn = prev.ancestor_ids.map((id) => context.layouts.get(id)?.contentColumn)
    .find((column) => column !== undefined)
  if (ownerColumn === undefined || columnOf(context.source, start, line.quote_depth) < ownerColumn) return
  context.report('quote-fence-ends-the-quote-above', start, start + match[2]!.length, '')
}

function runLines(model: LineModel<BlockRun>, walked: readonly Walked[], rules: Active, context: LintContext,
  quoteFence: boolean): void {
  if (rules.lines.length === 0) return
  // The paths are built on the first finding: most documents have none.
  let paths: string[] | undefined
  let tagEnd = 0
  let at = 0
  const lineContext: LintContext = { ...context, report: (id, start, end, _path, values, message) => {
    if (context.allBareTags && id === 'bare-html-tag') tagEnd = end
    paths ??= linePaths(walked, context, context.lines.length)
    context.report(id, start, end, paths[at]!, values, message)
  } }
  for (const line of model.lines.all()) {
    if (context.localLines !== undefined && context.localLines[line.number] !== 1) continue
    const runs = lineRuns(rules, line.leaf)
    if (runs.length === 0) continue
    at = line.number - 1
    for (const run of runs) run(line, '', lineContext)
    if (tagEnd > line.start) remainingTags(line, tagEnd, context)
    if (quoteFence) reportListQuoteFence(line, lineContext)
  }
}

// A tag contains no second opening angle. Escaping it exposes exactly the first tag
// of the remaining masked text. Batch those independent starts into one writer readback.
const TAG_RULE = DATA_RULES.find(rule => rule.id === 'bare-html-tag')

function remainingTags(line: ModelLine, end: number, context: LintContext): void {
  if (TAG_RULE?.over !== 'line' || !line.text.includes('<', end - line.start)) return
  let next = end
  const suffix = { ...line }
  const collect: LintContext = { ...context, report(id, start, stop) {
    context.report(id, start, stop, '')
    next = stop
  } }
  do {
    suffix.start = next
    suffix.text = line.text.slice(next - line.start)
    TAG_RULE.run(suffix, '', collect)
  } while (next > suffix.start && next < line.end)
}

// The pinned data rule requires nonspace text after an old alignment run. C2-B-171 also covers an empty
// cell after the separating space; this branch joins the data rule when the spec pin advances.
const EMPTY_CELL_ALIGNMENT = /^=?\s*(?<prefix>(?<mark>[<>~][\^v~]?|\?[\^v~])(?:\{\s*(?<block>[^{}]*?)\s*\})?)[ \t]\s*$/d
const LONE_LESS_THAN = /^=?\s*<[ \t]\s*$/

function matchEmptyCellAlignment(block: ModelBlock): RegExpExecArray | null {
  if (block.type !== 'table_cell' || block.source_format !== 'pipe'
    || (block.text.startsWith('=') && !('header' in block.node && block.node.header))) return null
  const match = EMPTY_CELL_ALIGNMENT.exec(block.text)
  return match !== null && !LONE_LESS_THAN.test(block.text) ? match : null
}

function hasAlignmentFinding(context: LintContext, from: number): boolean {
  for (let index = from; index < context.diagnostics.length; index++) {
    if (context.diagnostics[index]?.code === 'deprecated-cell-alignment') return true
  }
  return false
}

function reportEmptyCellAlignment(block: ModelBlock, context: LintContext): void {
  const match = matchEmptyCellAlignment(block)
  if (match === null) return
  const prefixSpan = match.indices?.groups?.['prefix']
  if (prefixSpan === undefined) return
  const mark = match.groups?.['mark'] ?? ''
  const bodySpan = match.indices?.groups?.['block']
  const braced = bodySpan !== undefined && bodySpan[0] !== bodySpan[1]
    ? `{${mark} ${match.groups?.['block'] ?? ''}}` : `{${mark}}`
  context.report('deprecated-cell-alignment', block.start + prefixSpan[0], block.start + prefixSpan[1], block.path,
    { prefix: match.groups?.['prefix'] ?? '', braced })
}

function runBlocks(model: LineModel<BlockRun>, context: LintContext, emptyCellAlignment: boolean): void {
  for (const [index, block] of model.blocks.entries()) {
    if (!selectedBlock(block.path, context.localBlocks)) continue
    const firstFinding = context.diagnostics.length
    for (const run of model.runs[index]!) run(block, block.path, context)
    if (emptyCellAlignment && !hasAlignmentFinding(context, firstFinding)) reportEmptyCellAlignment(block, context)
  }
}

function runInline(walk: DataWalk, rules: Active, context: LintContext): void {
  for (const record of walk.inline) {
    if (!selectedBlock(record.path, context.localBlocks)) continue
    const runs = rules.inline.get(record.type)
    if (runs !== undefined) for (const run of runs) run(record, record.path, context)
  }
}

function selectedBlock(path: string, selected: ReadonlySet<number> | undefined): boolean {
  if (selected === undefined || !path.startsWith('/children/')) return true
  const end = path.indexOf('/', 10)
  return selected.has(Number(path.slice(10, end < 0 ? undefined : end)))
}

/** The walk that the lint visit fills for the data rules that `active` keeps, or undefined when none is on. */
export function startDataWalk(document: Node, context: LintContext, active: (id: RuleId) => boolean,
  defaults: boolean): DataWalk | undefined {
  const rules = activeRules(active, defaults)
  const model = rules.lines.length > 0 || rules.blocks.length > 0 || rules.inline.size > 0
  if (!model && rules.attributes.length === 0) return undefined
  rules.walkTypes ??= new Set([...rules.inline.keys(), ...rules.needInline])
  return new DataWalk(document, rules.walkTypes, context, rules.attributes.length > 0, model)
}

/** Run the data rules that `active` keeps on the model of the parsed document, walked by the lint visit. */
export function runDataRules(walk: DataWalk, context: LintContext, active: (id: RuleId) => boolean, defaults: boolean): void {
  const rules = activeRules(active, defaults)
  if (rules.attributes.length > 0) runAttributes(walk, rules, context)
  if (rules.lines.length === 0 && rules.blocks.length === 0 && rules.inline.size === 0) return
  const model = buildModel(walk.walked, context, (type, parent) => blockRuns(rules, type, parent), rules.needBlocks)
  useRecords(model.blocks, walk.inline, () => walk.ids(), () => model.lines.all())
  // The hand-written node rules report during the visit, before the line rules: findings at one offset keep that order.
  runBlocks(model, context, active('deprecated-cell-alignment'))
  runInline(walk, rules, context)
  runLines(model, walk.walked, rules, context, active('quote-fence-ends-the-quote-above'))
  // The lookup index holds every record of the document; kept past the call it would hold the whole document alive.
  useRecords([], [])
}
