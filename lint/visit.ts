// Source facts shared by lint and the writer's checks on canonical spelling.
import { childNodes, forEachSlot, type Node, SOURCE_ORDER } from '../src/ast.ts'
import { NODE_SLOTS } from '../src/ast-tables.ts'
import { isCompactEmptyCell } from '../src/ast-table.ts'
import { markNodeLines, sourceLines } from './source.ts'
import type { Line, LintContext } from './types.ts'

export interface Control {
  kind: 'disable-line' | 'disable-next-line' | 'disable' | 'enable'
  ids: string[]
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

function visitChildren(node: Node, path: string, context: LintContext, controls: Control[][] | null, quotes: number,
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

export function visit(node: Node, path: string, context: LintContext, controls: Control[][] | null, quotes: number,
  local = false, emit = true): void {
  if (!local) {
    context.nodeTypes.set(path, node.type)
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

const CONTENT_TYPES: ReadonlySet<Node['type']> = new Set([
  'paragraph', 'caption', 'line', 'heading', 'definition_term', 'thematic_break', 'table_row',
])
const LINE_MARK_TYPES: ReadonlySet<Node['type']> = new Set([
  'paragraph', 'caption', 'definition_term', 'heading', 'line', 'table_row',
  'code_block', 'raw_block', 'frontmatter', 'comment',
])

/** Dispatch source facts only for node kinds that can contribute them. */
function markVisitFacts(node: Node, path: string, context: LintContext, controls: Control[][] | null, quotes: number): void {
  const facts = VISIT_FACTS.get(node.type) ?? 0
  if (facts === 0) return
  const type = node.type
  const pos = node.pos
  if (pos !== undefined && (facts & FACT_CLOSER) !== 0) markDescriptionAndCloser(node, context)
  if (pos !== undefined && (facts & FACT_LINE) !== 0) {
    markNodeLines(context.lines, type === 'comment' && node.form === 'block' ? 'comment_block' : type,
      path, pos.startLine, pos.endLine)
  }
  if (pos !== undefined && (facts & FACT_CONTENT) !== 0) markContent(node, context)
  if ((facts & FACT_OPAQUE) !== 0) maskLeaf(node, path, context, quotes)
  if (controls !== null && (facts & FACT_CONTROL) !== 0) collectControl(node, context, controls)
}

function collectControl(node: Node, context: LintContext, controls: Control[][]): void {
  const control = controlOf(node, context)
  if (control !== null && node.pos !== undefined) controls[node.pos.startLine]?.push(control)
}

/** A leaf block starts its first line's text, and each break ends where the next line's text starts. */
function markContent(node: Node, context: LintContext): void {
  const pos = node.pos
  if (pos === undefined) return
  const offset = CONTENT_TYPES.has(node.type) ? pos.startOffset
    : node.type === 'soft_break' || node.type === 'hard_break' ? pos.endOffset : undefined
  if (offset === undefined) return
  const line = context.lines[(node.type === 'soft_break' || node.type === 'hard_break' ? pos.endLine : pos.startLine) - 1]
  const at = context.chars[offset] ?? line?.start
  // A caption's paragraph starts behind the caption's own marker, which stays part of the line's text.
  if (line !== undefined && at !== undefined && (line.content === undefined || at < line.content)) line.content = at
}

const OPAQUE_LEAF_TYPES: ReadonlySet<Node['type']> = new Set(['autolink', 'code', 'raw_inline', 'literal_inline', 'math', 'comment',
  'code_block', 'raw_block', 'frontmatter', 'include', 'link_reference_definition', 'abbreviation_def'])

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

function maskLeaf(node: Node, path: string, context: LintContext, quotes: number): void {
  if (!OPAQUE_LEAF_TYPES.has(node.type)) return
  const layout = context.layouts.get(path)
  const startOffset = node.pos?.startOffset ?? layout?.startOffset
  const endOffset = node.pos?.endOffset ?? layout?.endOffset
  if (startOffset === undefined || endOffset === undefined) return
  const start = context.chars[startOffset] ?? 0
  const end = context.chars[endOffset] ?? context.source.length
  context.leafMask.fill(1, start, end)
  if (!BLOCK_OPAQUE.has(node.type)) unmaskQuotePrefixes(quotes, start, end, context)
}

// C2-B-027: the quote marks that prefix a later line of an inline span in a quote are no characters of the span.
function unmaskQuotePrefixes(quotes: number, start: number, end: number, context: LintContext): void {
  if (quotes === 0) return
  for (let line = context.source.indexOf('\n', start); line >= 0 && line + 1 < end; line = context.source.indexOf('\n', line + 1)) {
    context.leafMask.fill(0, line + 1, Math.min(quotePrefixEnd(context.source, line + 1, quotes), end))
  }
}

/** The end of up to `quotes` quote marks, each with its leading and one following space or tab, from `at`. */
function quotePrefixEnd(source: string, at: number, quotes: number): number {
  const blank = (char: string | undefined): boolean => char === ' ' || char === '\t'
  for (let mark = 0; mark < quotes; mark++) {
    while (blank(source[at])) at++
    if (source[at] !== '>') break
    at++
    if (blank(source[at])) at++
  }
  return at
}

const BLOCK_OPAQUE: ReadonlySet<Node['type']> = new Set([
  'code_block', 'raw_block', 'frontmatter', 'link_reference_definition', 'abbreviation_def',
])

function needsMasking(line: Line, mask: Uint8Array): boolean {
  return !line.opaque && (line.text.includes('\\') || mask.subarray(line.start, line.end).includes(1))
}

export function maskLine(line: Line, mask: Uint8Array): Line {
  if (!needsMasking(line, mask)) return line
  const chars = line.text.split('')
  let changed = false
  // The backslashes right before `at`, counted as the loop goes: counting back from each one made a run quadratic.
  let slashes = 0
  for (let at = 0; at < chars.length; at++) {
    const code = line.text.charCodeAt(at)
    const punct = (code >= 33 && code <= 47) || (code >= 58 && code <= 64) || (code >= 91 && code <= 96)
      || (code >= 123 && code <= 126)
    const before = punct ? slashes : 0
    slashes = code === 92 ? slashes + 1 : 0
    if (mask[line.start + at] !== 1 && before % 2 === 0) continue
    chars[at] = '\0'
    changed = true
  }
  return changed ? { ...line, text: chars.join('') } : line
}

export function sourceContext(source: string, report: LintContext['report']): LintContext {
  return {
    source, ...sourceLines(source), leafMask: new Uint8Array(source.length), options: {}, layouts: new Map(), nodeTypes: new Map(),
    nodeRules: new Map(), diagnostics: [], findingLines: [], report,
    state: { footnoteKeys: new Map(), attachedLines: new Set(), containerClosers: new Set(), usedFootnotes: new Set(), headings: [] },
  }
}
