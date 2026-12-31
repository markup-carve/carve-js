import { CONTENT_TYPES, markContent, maskLeaf, maskLine, OPAQUE_LEAF_TYPES } from '../src/lint-source.ts'
import { expandedHeadings } from './expanded-headings.ts'
import { lintSnippets, reconcileSnippetFootnotes, SNIPPET_RULES } from './snippets.ts'
import { childNodes, cloneTree, forEachSlot, type DocumentNode, type Node, SOURCE_ORDER } from '../src/ast.ts'
import { NODE_SLOTS } from '../src/ast-tables.ts'
import { resolve } from '../src/resolve.ts'
import { withTextTypography } from '../src/ast-text.ts'
import { parseWithLayoutForLint } from '../src/api.ts'
import type { SourceLayout } from '../src/layout.ts'
import { hasIncludeResolver, parseOptions } from './parse-options.ts'
import { copyDiagnostic } from './copy-diagnostic.ts'
import { isCompactEmptyCell } from '../src/ast-table.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { CarveOptionError, unreadOption } from '../src/options.ts'
import { optionsReadBy } from '../src/call-stages.ts'
import { CATALOG, type RuleId } from './catalog.ts'
import { LINE_RULES } from './spelling.ts'
import { finishStructure, NODE_RULES } from './structure.ts'
import { findingKey, lintIncludes } from './includes.ts'
import { markNodeLines, sourceLines } from './source.ts'
import { type AuthoredFacts, type Control, type Line, type LintContext, type LintOptions, type LintResult, type Rule } from './types.ts'
import { DATA_RULE_IDS, runDataRules, startDataWalk } from './data-rules.ts'
import { colonRuns, DataWalk } from './data-model.ts'
import { DATA_RULES } from './data-tables.ts'
import { RULE_SCOPES } from './rule-scopes.ts'
import { active } from './active.ts'
import { joinedRowLines } from './joined-rows.ts'
import { sourceOrder } from './entry-order.ts'

function plainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** C2-H-137, C2-W-109: validate the lint options before reading any value. */
function validateRuleSettings(rules: unknown): void {
  if (rules === undefined) return
  if (!plainRecord(rules)) throw new CarveOptionError('rules', 'not a map')
  for (const [name, value] of Object.entries(rules)) {
    if (!Object.hasOwn(CATALOG, name) || (value !== 'on' && value !== 'off')) {
      throw new CarveOptionError('rules', `invalid rule ${name}`)
    }
  }
}

const LINT_OPTIONS: ReadonlySet<string> = new Set(optionsReadBy('lint'))

export function validateOptions(options: unknown): asserts options is LintOptions {
  if (!plainRecord(options)) throw new CarveOptionError('lint', 'not an object')
  for (const name of Object.keys(options)) {
    if (!LINT_OPTIONS.has(name)) throw unreadOption(name)
  }
  const platforms = options['platforms']
  if (platforms !== undefined && (!Array.isArray(platforms) || !platforms.every((item) => item === 'github'))) {
    throw new CarveOptionError('platforms', 'not a list of supported platform names')
  }
  validateRuleSettings(options['rules'])
  if (options['upgrade'] !== undefined && typeof options['upgrade'] !== 'boolean') throw new CarveOptionError('upgrade', 'not a boolean')
  if (options['headingIds'] !== undefined && !['off', 'keep-case', 'lower', 'ascii', 'ascii-lower', 'ascii-strict', 'ascii-strict-lower'].includes(String(options['headingIds']))) {
    throw new CarveOptionError('headingIds', 'unknown value')
  }
}

const VERSION_KEY = /^[ \t]*(?:carve|carve-version):[ \t]*(\S+)[ \t]*$/

/** C2-W-156, C2-B-231: the line-1 frontmatter declares a Carve version below 0.2, such as `0.1` or `0.1.13`. */
function declaresBelow02(document: Node): boolean {
  const first = document.type === 'document' ? document.children[0] : undefined
  if (first?.type !== 'frontmatter' || first.pos?.startLine !== 1) return false
  for (const line of first.value.split('\n')) {
    const version = VERSION_KEY.exec(line)?.[1]
    if (version === undefined) continue
    if (!/^\d+(?:\.\d+)*$/.test(version)) return false
    const [major, minor = '0'] = version.split('.')
    return /^0+$/.test(major ?? '') && /^0*1?$/.test(minor)
  }
  return false
}

function message(id: RuleId, values: Record<string, string>, index: number): string {
  const templates: readonly string[] = CATALOG[id].messages
  const template = templates[index] ?? templates[0] ?? ''
  let output = ''
  let at = 0
  while (at < template.length) {
    const open = template.indexOf('${', at)
    if (open < 0) return output + template.slice(at)
    const close = template.indexOf('}', open + 2)
    if (close < 0) return output + template.slice(at)
    const key = template.slice(open + 2, close)
    output += template.slice(at, open) + (values[key] ?? template.slice(open, close + 1))
    at = close + 1
  }
  return output
}

function controlIds(tail: string): string[] {
  const ids: string[] = []
  let start = -1
  for (let at = 0; at <= tail.length; at++) {
    const separator = at === tail.length || tail[at] === ' ' || tail[at] === ','
    if (!separator && start < 0) start = at
    if (separator && start >= 0) {
      ids.push(tail.slice(start, at))
      start = -1
    }
  }
  return ids
}

function controlOf(node: Node, context: LintContext): Control | null {
  if (node.type !== 'comment' || node.form !== 'line' || node.pos === undefined) return null
  const start = context.chars[node.pos.startOffset] ?? 0
  const end = context.chars[node.pos.endOffset] ?? context.source.length
  const raw = context.source.slice(start, end)
  const marker = raw.indexOf('%%')
  if (marker < 0 || raw[marker + 2] !== ' ' || raw[marker + 3] === ' ') return null
  const value = node.value
  if (!value.startsWith('carve-lint-')) return null
  const suffix = value.slice('carve-lint-'.length)
  const kinds: readonly Control['kind'][] = ['disable-next-line', 'disable-line', 'disable', 'enable']
  for (const kind of kinds) {
    if (!suffix.startsWith(kind)) continue
    const tail = suffix.slice(kind.length)
    if (tail !== '' && tail[0] !== ' ' && tail[0] !== ',') return null
    return { kind, ids: controlIds(tail) }
  }
  return null
}

function runNodeRules(node: Node, path: string, context: LintContext): void {
  for (const rule of context.nodeRules.get(node.type) ?? []) rule.checkNode?.(node, path, context)
}

function nodeRulesByType(options: LintOptions, scope?: 'document' | 'local'): Map<Node['type'], Rule[]> {
  const byType = new Map<Node['type'], Rule[]>()
  for (const rule of NODE_RULES) {
    if (!active(rule.id, options) || DATA_RULE_IDS.has(rule.id)) continue
    if (scope !== undefined && (RULE_SCOPES[rule.id] === 'document') !== (scope === 'document')) continue
    for (const type of rule.nodes ?? []) {
      const rules = byType.get(type)
      if (rules === undefined) byType.set(type, [rule])
      else rules.push(rule)
    }
  }
  return byType
}

// `quotes` counts the block quotes whose children hold the node.
const CORE_SHAPES: Array<[string, string[]]> = [...NODE_SLOTS]
  .map(([type, slots]) => [type, slots.filter((slot) => !slot.startsWith('metadata.'))])
const CHILDREN_ONLY_TYPES = new Set(CORE_SHAPES.filter(([, slots]) => slots.length === 1 && slots[0] === 'children')
  .map(([type]) => type))
const LEAF_TYPES = new Set(CORE_SHAPES.filter(([, slots]) => slots.length === 0).map(([type]) => type))

const sourceSpan = (node: Node): string | undefined => node.pos === undefined ? undefined
  : `${node.type}:${node.pos.file ?? ''}:${node.pos.startOffset}:${node.pos.endOffset}`
const NO_SPANS: ReadonlyMap<string, readonly Node[]> = new Map()

type ViewValue = unknown
const RESOLVED_NUMBER_TYPES = new Set([
  'footnote_ref', 'inline_footnote', 'figure_group', 'table', 'paragraph', 'code_block',
  'block_quote', 'include', 'block_extension', 'math',
])

const resolvedNumber = (type: ViewValue, key: string): boolean =>
  (key === 'number' && typeof type === 'string' && RESOLVED_NUMBER_TYPES.has(type))
  || (type === 'caption_number' && key === 'n')

/** Resolution may add these fields to one view after a claim copied the other view. */
const lintKeys = (value: object): string[] => {
  const type: ViewValue = Reflect.get(value, 'type')
  return Object.keys(value).filter((key) => key !== 'generatedId' && !(type === 'xref' && key === 'href')
    && !resolvedNumber(type, key))
}

function compareArray(a: ViewValue[], b: ViewValue[], pending: [ViewValue, ViewValue][]): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index++) pending.push([a[index], b[index]])
  return true
}

function compareRecord(a: object, b: object, pending: [ViewValue, ViewValue][]): boolean {
  const keys = lintKeys(a)
  if (keys.length !== lintKeys(b).length) return false
  for (const key of keys) {
    if (!Object.hasOwn(b, key)) return false
    pending.push([Reflect.get(a, key), Reflect.get(b, key)])
  }
  return true
}

/** Compare authored structure iteratively, so deeply nested fallbacks remain safe. */
function sameLintView(left: Node, right: Node): boolean {
  const pending: [ViewValue, ViewValue][] = [[left, right]]
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [a, b] = pair
    if (a === b) continue
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
    if (Array.isArray(a) !== Array.isArray(b)) return false
    if (Array.isArray(a) && Array.isArray(b)) {
      if (!compareArray(a, b, pending)) return false
      continue
    }
    if (!compareRecord(a, b, pending)) return false
  }
  return true
}

/** A fallback child is redundant only when a claimed child or slot covers the same source span. */
function representedSpans(node: Node): ReadonlyMap<string, readonly Node[]> {
  if (node.type !== 'block_extension' && node.type !== 'inline_extension') return NO_SPANS
  const spans = new Map<string, Node[]>()
  for (const child of [...node.children, ...Object.values(node.slots ?? {}).flat()]) {
    const span = sourceSpan(child)
    if (span === undefined) continue
    const nodes = spans.get(span) ?? []
    nodes.push(child)
    spans.set(span, nodes)
  }
  return spans
}

function inertLintNode(parent: Node, child: Node, index: number, count: number, step: string,
  represented: ReadonlyMap<string, readonly Node[]>, context: LintContext): boolean {
  const copies = step === 'fallback' ? represented.get(sourceSpan(child) ?? '') : undefined
  if (copies?.some((copy) => sameLintView(copy, child))) {
    context.dataWalk?.collectFallbackIds(child)
    return true
  }
  return inertTableNode(parent, child, index, count, context)
}

function visitChildren(node: Node, path: string, context: LintContext, controls: Control[][], quotes: number,
  local = false, emit = true): void {
  if (node.metadata === undefined) {
    if (LEAF_TYPES.has(node.type)) return
    if (CHILDREN_ONLY_TYPES.has(node.type)) {
      const children = childNodes(node)
      for (let index = 0; index < children.length; index++) {
        const child = children[index]!
        if (inertTableNode(node, child, index, children.length, context)) continue
        const childPath = `${path}/children/${index}`
        context.dataWalk?.child(child, childPath, node, path, index)
        visit(child, childPath, context, controls, quotes, local, emit)
      }
      return
    }
  }
  const represented = node.type === 'block_extension' || node.type === 'inline_extension'
    ? representedSpans(node) : NO_SPANS
  forEachSlot(node, (nodes, step, single) => {
    const inner = node.type === 'block_quote' && step === 'children' ? quotes + 1 : quotes
    if (single) {
      const child = nodes[0]
      if (child === undefined) return
      const childPath = `${path}/${step}`
      context.dataWalk?.child(child, childPath, node, path, 0)
      visit(child, childPath, context, controls, inner, local, emit)
    } else {
      for (let index = 0; index < nodes.length; index++) {
        const child = nodes[index]
        if (child === undefined) continue
        if (inertLintNode(node, child, index, nodes.length, step, represented, context)) continue
        const childPath = `${path}/${step}/${index}`
        context.dataWalk?.child(child, childPath, node, path, index)
        visit(child, childPath, context, controls, inner, local, emit)
      }
    }
  }, SOURCE_ORDER)
}

/** Keep the last cell as the line model's leaf, but omit preceding cells with no lint facts. */
function inertTableNode(parent: Node, child: Node, index: number, count: number, context: LintContext): boolean {
  if (child.type === 'table_column') return Object.keys(child).length === 1
  return parent.type === 'table_row' && index < count - 1 && child.type === 'table_cell'
    && (isCompactEmptyCell(child) || plainEmptyCell(child, context))
}

function plainEmptyCell(node: Node, context: LintContext): boolean {
  if (node.type !== 'table_cell' || node.pos === undefined || node.children.length !== 1) return false
  if (Object.keys(node).some((key) => key !== 'type' && key !== 'header' && key !== 'children' && key !== 'pos')) return false
  const paragraph = node.children[0]
  if (paragraph?.type !== 'cell_paragraph' || paragraph.children.length !== 0) return false
  const start = context.chars[node.pos.startOffset]
  const end = context.chars[node.pos.endOffset]
  return start !== undefined && end !== undefined && context.source.slice(start, end).trim() === ''
}

const CONTAINER_CLOSER_TYPES: ReadonlySet<Node['type']> = new Set(['div', 'admonition', 'figure_group', 'line_block', 'block_quote'])

function markDescriptionAndCloser(node: Node, context: LintContext): void {
  const pos = node.pos
  if (pos === undefined) return
  if (CONTAINER_CLOSER_TYPES.has(node.type) && pos.endLine > pos.startLine
    && /^\s*:{3,}\s*$/.test(context.lines[pos.endLine - 1]?.text ?? '')) context.state.containerClosers.add(pos.endLine)
}

/** The footnote and reference keys that several rules read, collected whichever of them run by hand. */
function collectKeys(node: Node, path: string, context: LintContext): void {
  if (node.type === 'footnote') context.state.footnoteKeys.set(path, node.key)
  // The platform rules read the used footnote keys.
  else if (node.type === 'footnote_ref') context.state.usedFootnotes.add(node.key)
  else if (node.type === 'heading') context.state.headings.push({ node, path })
}

function visit(node: Node, path: string, context: LintContext, controls: Control[][], quotes: number,
  local = false, emit = true): void {
  if (!local) {
    context.nodeTypes.set(path, node.type === 'block_extension' && node.source?.form === 'div' ? 'div' : node.type)
    collectKeys(node, path, context)
    // C2-A-027: the parse lifts `{:fr}` into `lang` (and `dir`), so an attribute line may leave `attrs` unset.
    if ((node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined) && node.pos !== undefined) {
      context.state.attachedLines.add(node.pos.startLine)
    }
    markVisitFacts(node, path, context, controls, quotes)
  }
  if (emit) runNodeRules(node, path, context)
  visitChildren(node, path, context, controls, quotes, local, emit)
}

const LINE_MARK_TYPES: ReadonlySet<Node['type']> = new Set([
  'paragraph', 'caption', 'definition_term', 'heading', 'line', 'table_row',
  'code_block', 'raw_block', 'frontmatter', 'comment',
])

/** C2-W-157: the lines of a row that a continuation row joined, which has no `pos` (C2-A-158), are lines of that row. */
function markLeafLines(node: Node, path: string, context: LintContext): void {
  const pos = node.pos ?? (node.type === 'table_row' ? joinedRowLines(path, context) : undefined)
  if (pos === undefined) return
  const type = node.type === 'comment' && node.form === 'block' ? 'comment_block' : node.type
  markNodeLines(context.lines, type, path, pos.startLine, pos.endLine)
  if (node.pos !== undefined) return
  // The first line of the joined row starts behind its container prefixes, as `markContent` says for a row with a `pos`.
  const line = context.lines[pos.startLine - 1]
  if (line !== undefined) line.content = context.chars[context.layouts.get(path)?.startOffset ?? 0] ?? line.start
}

/** Dispatch source facts only for node kinds that can contribute them. */
function markVisitFacts(node: Node, path: string, context: LintContext, controls: Control[][], quotes: number): void {
  const facts = VISIT_FACTS.get(node.type) ?? 0
  if (facts === 0) return
  const pos = node.pos
  if (pos !== undefined && (facts & FACT_CLOSER) !== 0) markDescriptionAndCloser(node, context)
  if ((facts & FACT_LINE) !== 0) markLeafLines(node, path, context)
  if (pos !== undefined && (facts & FACT_CONTENT) !== 0) markContent(node, context)
  if ((facts & FACT_OPAQUE) !== 0) maskLeaf(node, context.layouts.get(path), context, quotes)
  if ((facts & FACT_CONTROL) !== 0 && pos !== undefined) {
    const control = controlOf(node, context)
    if (control !== null) controls[pos.startLine]!.push(control)
  }
}

const FACT_LINE = 1
const FACT_CONTENT = 2
const FACT_OPAQUE = 4
const FACT_CLOSER = 8
const FACT_CONTROL = 16

const VISIT_FACTS: ReadonlyMap<Node['type'], number> = (() => {
  const flags = new Map<Node['type'], number>()
  const add = (types: ReadonlySet<Node['type']>, bit: number): void => {
    for (const type of types) flags.set(type, (flags.get(type) ?? 0) | bit)
  }
  add(LINE_MARK_TYPES, FACT_LINE)
  add(CONTENT_TYPES, FACT_CONTENT)
  add(new Set<Node['type']>(['soft_break', 'hard_break']), FACT_CONTENT)
  add(OPAQUE_LEAF_TYPES, FACT_OPAQUE)
  add(CONTAINER_CLOSER_TYPES, FACT_CLOSER)
  flags.set('comment', (flags.get('comment') ?? 0) | FACT_CONTROL)
  return flags
})()

function named(control: Control, id: string): boolean {
  return control.ids.length === 0 || control.ids.includes(id)
}

function suppressed(id: string, line: number, controls: Control[][], state: Map<string, boolean>): boolean {
  const own = controls[line] ?? []
  const previous = controls[line - 1] ?? []
  for (const item of own) if (item.kind === 'disable-line' && named(item, id)) return true
  for (const item of previous) if (item.kind === 'disable-next-line' && named(item, id)) return true
  return state.get(id) === true
}

function findingsByLine(context: LintContext): Diagnostic[][] {
  const byLine: Diagnostic[][] = Array.from({ length: context.lines.length + 1 }, () => [])
  for (let index = 0; index < context.diagnostics.length; index++) {
    const diagnostic = context.diagnostics[index]
    const line = context.findingLines[index]
    if (diagnostic !== undefined && line !== undefined) byLine[line]!.push(diagnostic)
  }
  return byLine
}

function updateDocumentScope(items: Control[], state: Map<string, boolean>): void {
  for (const control of items) {
    if (control.kind !== 'disable' && control.kind !== 'enable') continue
    const ids = control.ids.length === 0 ? Object.keys(CATALOG) : control.ids
    for (const id of ids) state.set(id, control.kind === 'disable')
  }
}

function filterControls(context: LintContext, controls: Control[][]): Diagnostic[] {
  const state = new Map<string, boolean>()
  const byLine = findingsByLine(context)
  const output: Diagnostic[] = []
  for (let line = 1; line <= context.lines.length; line++) {
    updateDocumentScope(controls[line] ?? [], state)
    for (const diagnostic of byLine[line] ?? []) {
      if (!suppressed(diagnostic.code, line, controls, state)) output.push(diagnostic)
    }
  }
  return output
}

/**
 * C2-W-103, C2-W-109: lint a 0.2 source with catalog messages and byte ranges. C2-N-085: with `includes` the files it
 * includes are linted too, each finding of one with its `file` and a range in that file.
 */
export function lint(source: string | PreparedLint, options?: LintOptions): Diagnostic[] {
  return lintWithDiagnostics(source, options).diagnostics
}

/** C2-T-024: the findings of `lint`, with the number of include failures the cap held back. */
export function lintWithDiagnostics(source: string | PreparedLint, options?: LintOptions): LintResult {
  if (typeof source !== 'string') {
    if (options !== undefined) throw new CarveOptionError('lint', 'options belong to prepareLint')
    return lintPrepared(source)
  }
  options ??= {}
  validateOptions(options)
  const facts: SourceFacts = { includes: true, suppressedDiagnostics: 0 }
  const own = lintSource(source, options, facts)
  return lintWithIncludes(source, options, facts, own)
}

/** A parse and its lint facts, retained for a caller that needs both the parse record and lint findings. */
export interface PreparedLint {
  readonly document: DocumentNode
  readonly diagnostics: Diagnostic[]
  readonly suppressedDiagnostics: number
}

type LintParse = ReturnType<typeof parseWithLayoutForLint> & { authored?: AuthoredFacts }
type PreparedState = { source: string, options: LintOptions, parsed: LintParse, cached?: never, layout?: never }
  | { source: string, options: LintOptions, cached: LintResult, layout: SourceLayout, parsed?: never }
const preparedLint = new WeakMap<object, PreparedState>()

export function reusedPreparedLint(source: string, options: LintOptions, document: DocumentNode,
  layout: SourceLayout, diagnostics: Diagnostic[], findings: Diagnostic[], suppressedDiagnostics: number): PreparedLint {
  const handle = { document, diagnostics, suppressedDiagnostics }
  preparedLint.set(handle, { source, options: { ...options }, layout, 
    cached: { diagnostics: findings.map(copyDiagnostic), suppressedDiagnostics } })
  return handle
}

/** Incremental fingerprints must see the same destinations as the lint rules. */
export function preparedLintTree(input: PreparedLint): DocumentNode {
  return preparedLint.get(input)?.parsed?.tree ?? input.document
}

export function preparedLayout(input: PreparedLint): SourceLayout | undefined {
  const state = preparedLint.get(input)
  return state?.parsed?.layout ?? state?.layout
}

export function prepareLint(source: string, options: LintOptions = {}): PreparedLint {
  validateOptions(options)
  const parsed = parseForLint(source, options, hasIncludeResolver(options), false)
  // The public parse record has only the selected extension view. Lint also reads the other view.
  const document = parsed.tree.extensions === undefined ? parsed.tree : cloneTree(parsed.tree)
  if (document !== parsed.tree) {
    const { smartTypography, quotes, headingIds, symbols } = parsed.resolved.settings
    withTextTypography(smartTypography, quotes, () => resolve(document, headingIds, null, symbols))
  }
  const handle = {
    document,
    diagnostics: parsed.diagnostics.map(copyDiagnostic),
    suppressedDiagnostics: parsed.suppressedDiagnostics,
  }
  preparedLint.set(handle, { source, options: { ...options }, parsed })
  return handle
}

function lintPrepared(input: object): LintResult {
  return lintPreparedWithReuse(input)
}

export interface LintReuse {
  unchanged: ReadonlySet<number>
  cached: readonly Diagnostic[]
  capture: (entries: readonly Diagnostic[]) => void
}

/** Internal session hook: the public lint and prepared-handle contracts stay unchanged. */
export function lintPreparedWithReuse(input: object, reuse?: LintReuse): LintResult {
  const prepared = preparedLint.get(input)
  if (prepared === undefined) throw new CarveOptionError('lint', 'not a prepared lint handle')
  if (prepared.cached !== undefined) {
    return { ...prepared.cached, diagnostics: prepared.cached.diagnostics.map(copyDiagnostic) }
  }
  const { source, options, parsed } = prepared
  const facts: SourceFacts = { includes: true, suppressedDiagnostics: 0 }
  const own = lintSource(source, options, facts, parsed, reuse)
  return lintWithIncludes(source, options, facts, own)
}

function lintWithIncludes(source: string, options: LintOptions, facts: SourceFacts, own: Diagnostic[]): LintResult {
  const { suppressedDiagnostics } = facts
  if (options.includes === undefined) return { diagnostics: uniqueFindings(own), suppressedDiagnostics }
  const rest: LintOptions = { ...options }
  // With extensions the expansion, which parses without them, may read another tree.
  const expands = facts.includes || options.extensions !== undefined
  // C2-N-020, C2-N-086: parse the slice with the same frontmatter eligibility as expansion.
  const all = lintIncludes(source, options.includes, { diagnostics: own, suppressedDiagnostics },
    (text, leading) => {
      const parsed = parseForLint(text, rest, true, true, leading)
      return lintSource(text, rest, undefined, parsed, undefined, leading)
    },
    (text, node, path) => lintPayload(text, node, path, rest), expands)
  return { ...all, diagnostics: sourceOrder(uniqueFindings(all.diagnostics)) }
}

// The slots or children of a claimed extension node and its fallback are two views of one source (C2-X-032), so the
// walk meets a construct of that source once per view (carve-js#6494).
function uniqueFindings(entries: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>()
  return entries.filter((entry) => {
    const key = findingKey(entry)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function createContext(source: string, options: LintOptions, layouts: LintContext['layouts']): LintContext {
  const position = sourceLines(source)
  const context: LintContext = {
    source, ...position, leafMask: new Uint8Array(source.length), options, layouts, nodeTypes: new Map(),
    nodeRules: nodeRulesByType(options),
    diagnostics: [], findingLines: [],
    state: { footnoteKeys: new Map(), attachedLines: new Set(), containerClosers: new Set(), usedFootnotes: new Set(), headings: [] },
    report(id, start, end, path, values = {}, index = 0) {
      const boundedStart = Math.max(0, Math.min(start, source.length))
      const boundedEnd = Math.max(boundedStart, Math.min(end, source.length))
      const startOffset = position.bytes[boundedStart] ?? 0
      const endOffset = position.bytes[boundedEnd] ?? startOffset
      context.diagnostics.push({ code: id, severity: CATALOG[id].severity, channel: 'lint',
        message: message(id, values, index), path, range: { startOffset, endOffset } })
      context.findingLines.push(position.offsetLines[boundedStart] ?? 1)
    },
  }
  return context
}

// C2-N-086: the rules that read the payload of a block, which also run on the child of a code include.
const PAYLOAD_RULES: ReadonlySet<string> = new Set(['bidi-control-in-source'])

/** C2-N-086: the findings of the payload rules on `node`, a block whose positions count in `text`, the file it came from. */
export function lintPayload(text: string, node: Node, path: string, options: LintOptions): Diagnostic[] {
  const context = createContext(text, options, new Map())
  for (const rule of NODE_RULES) {
    if (PAYLOAD_RULES.has(rule.id) && rule.nodes?.includes(node.type) && active(rule.id, options)) rule.checkNode?.(node, path, context)
  }
  return context.diagnostics
}

function controlRows(context: LintContext): Control[][] {
  return Array.from({ length: context.lines.length + 1 }, () => [])
}

export function authoredFacts(source: string, document: DocumentNode, layout: SourceLayout): AuthoredFacts {
  const context = createContext(source, {}, new Map(layout.nodes.map((entry) => [entry.path, entry])))
  const walk = new DataWalk(document, new Set(), context)
  context.dataWalk = walk
  const controls = controlRows(context)
  visit(document, '', context, controls, 0, false, false)
  return { colonRuns: colonRuns(walk.walked, context), containerClosers: context.state.containerClosers, controls }
}

function parseForLint(source: string, options: LintOptions, suppressNoResolver: boolean, compactTables = true, leading = true): LintParse {
  let authored: AuthoredFacts | undefined
  const reads = (options.extensions?.length ?? 0) > 0 && (source.includes(':::') || source.includes('carve-lint-'))
  const parsed = parseWithLayoutForLint(source, parseOptions(options), suppressNoResolver, compactTables, leading,
    reads ? (document, layout) => { authored = authoredFacts(source, document, layout) } : undefined)
  return authored === undefined ? parsed : { ...parsed, authored }
}

interface SourceFacts { includes: boolean, suppressedDiagnostics: number }

function lintSource(source: string, options: LintOptions, facts?: SourceFacts, prepared?: LintParse,
  reuse?: LintReuse, leading = true): Diagnostic[] {
  const parsed = prepared ?? parseForLint(source, options, hasIncludeResolver(options))
  if (facts !== undefined) {
    facts.includes = parsed.includes
    facts.suppressedDiagnostics = parsed.suppressedDiagnostics
  }
  if (options.upgrade !== true && declaresBelow02(parsed.tree)) options = { ...options, upgrade: true }
  const context = createContext(source, options, new Map(parsed.layout.nodes.map((entry) => [entry.path, entry])))
  context.frontmatterOpens = leading
  context.resolved = parsed.resolved
  const expanded = expandedHeadings(source, parsed.resolved)
  if (expanded !== undefined) {
    context.expanded = expanded
    context.resolved = expanded.resolved
  }
  context.joined = parsed.joined
  context.contentLines = parsed.contentLines
  const { authored } = parsed
  if (authored !== undefined) {
    context.authored = authored
    for (const line of authored.containerClosers) context.state.containerClosers.add(line)
  }
  const seen = controlRows(context)
  runRules(parsed, context, seen, reuse)
  // C2-T-031: a parse also writes the render losses of a failed claim (C2-X-050); lint returns its parse channel only.
  const parseFindings = parsed.diagnostics.filter((entry) => entry.channel === 'parse' &&
    (!hasIncludeResolver(options) || entry.code !== 'include-no-resolver'))
  return reconcileSnippetFootnotes(source, parsed.tree,
    sourceOrder([...parseFindings, ...filterControls(context, authored?.controls ?? seen)]))
}

function runRules(parsed: LintParse, context: LintContext, controls: Control[][], reuse?: LintReuse): void {
  const options = context.options
  // The default rule set is the same on every call, so its compiled rule lists are kept.
  const defaults = options.rules === undefined && options.platforms === undefined && options.upgrade !== true
  const global = (id: RuleId): boolean => active(id, options) && RULE_SCOPES[id] === 'document'
  const local = (id: RuleId): boolean => active(id, options) && RULE_SCOPES[id] !== 'document'
  const walk = startDataWalk(parsed.tree, context, reuse === undefined ? (id) => active(id, options) : global,
    defaults && reuse === undefined)
  if (walk !== undefined) context.dataWalk = walk
  if (reuse !== undefined) context.nodeRules = nodeRulesByType(options, 'document')
  visit(parsed.tree, '', context, controls, 0)
  const scanLines = context.lines.map((line) => maskLine(line, context.leafMask))
  if (reuse !== undefined) runDocumentDataRules(walk, context, scanLines, global, reuse, defaults)
  if (reuse !== undefined) runLocalBlocks(parsed.tree, context, controls, scanLines, local, reuse.unchanged)
  finishStructure(context)
  lintSnippets(parsed.tree, context, (id) => active(id, options))
  runLineRules(context, scanLines)
  if (reuse === undefined) runDocumentDataRules(walk, context, scanLines, global, reuse, defaults)
  if (reuse !== undefined) addCachedFindings(context, reuse)
}

function runDocumentDataRules(walk: ReturnType<typeof startDataWalk>, context: LintContext, scanLines: Line[],
  global: (id: RuleId) => boolean, reuse: LintReuse | undefined, defaults: boolean): void {
  if (walk === undefined) return
  if (reuse !== undefined) runDataRules(walk, { ...context, lines: scanLines }, global, false)
  else runDataRules(walk, { ...context, lines: scanLines }, (id) => active(id, context.options), defaults)
}

function runLineRules(context: LintContext, scanLines: Line[]): void {
  const options = context.options
  const activeLineRules = LINE_RULES.filter((rule) => active(rule.id, options) && !DATA_RULE_IDS.has(rule.id))
  for (const line of scanLines) {
    if (line.opaque) continue
    for (const rule of activeLineRules) rule.checkLine?.(line, context)
  }
}

function addCachedFindings(context: LintContext, reuse: LintReuse): void {
  for (const entry of reuse.cached) {
    context.diagnostics.push(entry)
    context.findingLines.push(context.offsetLines[context.chars[entry.range?.startOffset ?? 0] ?? 0] ?? 1)
  }
  reuse.capture(context.diagnostics)
}

/** Local rules visit only damaged blocks; the full visit above collected every cross-block fact. */
function runLocalBlocks(document: DocumentNode, context: LintContext, controls: Control[][], scanLines: Line[],
  activeLocal: (id: RuleId) => boolean, unchanged: ReadonlySet<number>): void {
  context.nodeRules = nodeRulesByType(context.options, 'local')
  const localWalk = startDataWalk(document, context, activeLocal, false)
  if (localWalk === undefined) delete context.dataWalk
  else context.dataWalk = localWalk
  const selected = new Uint8Array(context.lines.length + 1)
  const needed = new Set<number>()
  document.children.forEach((_child, index) => {
    if (unchanged.has(index)) return
    for (const neighbor of [index - 1, index, index + 1]) {
      if (neighbor >= 0 && neighbor < document.children.length) needed.add(neighbor)
    }
  })
  document.children.forEach((child, index) => {
    if (!needed.has(index)) return
    const path = `/children/${index}`
    localWalk?.child(child, path, document, '', index)
    visit(child, path, context, controls, 0, true, !unchanged.has(index))
    if (!unchanged.has(index) && child.pos !== undefined) selected.fill(1, child.pos.startLine, child.pos.endLine + 1)
  })
  if (localWalk !== undefined) runDataRules(localWalk, { ...context, lines: scanLines, localLines: selected,
    localBlocks: new Set([...needed].filter((index) => !unchanged.has(index))) },
    activeLocal, false)
}

export const IMPLEMENTED_RULES: readonly Rule[] = [
  ...[...LINE_RULES, ...NODE_RULES].filter((rule) => !DATA_RULE_IDS.has(rule.id)),
  ...DATA_RULES.map((rule): Rule => ({ id: rule.id, ...(rule.over === 'line' ? { lines: true } : {}) })),
  ...SNIPPET_RULES,
  // A void catalog row is accepted as a rule setting and never reports.
  ...(Object.keys(CATALOG) as RuleId[]).filter((id) => 'status' in CATALOG[id] && CATALOG[id].status === 'void')
    .map((id): Rule => ({ id })),
]
export type { LintOptions, LintResult } from './types.ts'
