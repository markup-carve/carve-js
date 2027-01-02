import { CarveError } from '../../src/error.ts'
import { CarveTreeError } from '../../src/tree-error.ts'
import {
  CarveRenderError, isUrlAllowed, MAX_TREE_DEPTH,
  type Attrs, type Block, type Diagnostic, type DocumentNode,
  type Inline, type ListNode, type TableCellNode, type TableRowNode,
} from '../../src/index.ts'
import { writeForImport, writeWithLossBudget } from '../../src/write.ts'

import type { ImportConstruct } from './hub-constructs.ts'
import { append } from '../../src/append.ts'

export type Format = 'markdown' | 'gfm' | 'djot' | 'bbcode' | 'html'
export type ImportDiagnostic = Diagnostic & {
  foreignType?: string
  sourceLine?: number
  fidelity?: 'preserved' | 'normalized' | 'degraded' | 'dropped'
  confidence?: 'exact' | 'inferred' | 'fallback'
}
export interface ImportResult {
  tree: DocumentNode
  source: string
  diagnostics: ImportDiagnostic[]
  /** C2-H-205: the losses past `maxLosses` that were counted, not kept. */
  suppressedDiagnostics?: number
  /** Markdown, GFM and Djot with the option `constructs`: each construct of the input in order, with whether the tree holds it. */
  constructs?: ImportConstruct[]
}

/** C2-M-082, C2-H-204, C2-H-205: the loss settings an import reads. */
export interface LossSettings {
  strictLosses?: boolean
  allowLosses?: readonly string[]
  maxLosses?: number
}

/** Why an import refuses its input (C2-M-006, C2-T-078, C2-T-080); the message carries the detail. */
export type ImportInputReason = 'input-too-long' | 'invalid-encoding' | 'invalid-input' | 'too-deep'

export class ImportInputError extends CarveError {
  override readonly name: string = 'ImportInputError'
  /** The `from` value of the import. */
  readonly from: string
  readonly reason: ImportInputReason
  constructor(message: string, from: string, reason: ImportInputReason = 'invalid-input', options?: ErrorOptions) {
    super(message, options)
    this.from = from
    this.reason = reason
  }
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** The text of an import input: a string as it is, bytes decoded as UTF-8; ill-formed bytes throw `ImportInputError`. */
export function importText(input: string | Uint8Array, from: string): string {
  if (typeof input === 'string') return input
  if (!(input instanceof Uint8Array)) throw new ImportInputError('the input is not text or bytes', from)
  try {
    return STRICT_UTF8.decode(input)
  } catch (error) {
    throw new ImportInputError('the input bytes are not well-formed UTF-8', from, 'invalid-encoding', { cause: error })
  }
}

/** The HTML option whose budget a refused import exhausted. */
export type ImportLimitOption = 'maxNodes' | 'maxDepth'

/** C2-M-114: a caller's HTML node or depth budget was exhausted before an import result could be returned. */
export class ImportLimitError extends CarveError {
  override readonly name = 'ImportLimitError'
  readonly from = 'html'
  readonly option: ImportLimitOption
  /** The budget the caller gave. */
  readonly limit: number
  constructor(option: ImportLimitOption, limit: number) {
    super(`HTML import ${option} limit of ${limit} exceeded`)
    this.option = option
    this.limit = limit
  }
}

/** C2-H-204, C2-H-205, C2-M-082: leaves out allowed losses, keeps the first `maxLosses` and marks them under `strictLosses`. */
function applyLossSettings(result: ImportResult, settings: LossSettings): ImportResult {
  const allowed = new Set(settings.allowLosses ?? [])
  const max = settings.maxLosses ?? 100
  const kept: ImportDiagnostic[] = []
  let losses = 0
  // The line-feed losses the writer only counted, as `complete` kept fewer than all (`writeWithLossBudget`).
  let suppressed = DROPPED.get(result) ?? 0
  const writerRefused = !allowed.has('writer-refused') && result.diagnostics.some((entry) => entry.code === 'writer-refused')
  for (const entry of result.diagnostics) {
    if (entry.channel !== 'render-loss') kept.push(entry)
    else if (allowed.has(entry.code)) continue
    else if (losses++ >= max) suppressed++
    else kept.push(settings.strictLosses === true ? { ...entry, severity: 'error' } : entry)
  }
  const capped = { ...result, diagnostics: kept, suppressedDiagnostics: suppressed }
  WRITER_REFUSALS.set(capped, writerRefused)
  if (!allowed.has('import-structure-repaired') && result.diagnostics.some(isExcessCells)) EXCESS_CELLS.add(capped)
  return capped
}

/** C2-T-085: the one shared loss of the GFM importer. The loss cap can hide its entries, so the result is kept here. */
const EXCESS_CELLS = new WeakSet<ImportResult>()

function isExcessCells(entry: ImportDiagnostic): boolean {
  return entry.code === 'import-structure-repaired' && entry.foreignType === 'tableRow'
}

const WRITER_REFUSALS = new WeakMap<ImportResult, boolean>()

/**
 * C2-T-034: only a `writer-refused` entry of C2-W-133 fails `carve import`; a field or structure the writer could not
 * spell is reported while the nearest source is written. The loss cap can hide that entry, so it is kept here.
 */
export function hasWriterRefusal(result: ImportResult): boolean {
  return WRITER_REFUSALS.get(result) ?? false
}

/**
 * C2-M-006, C2-M-082: runs one import; a refusal becomes `ImportInputError` and `strictLosses` makes each loss an error.
 * C2-H-204, C2-H-205: allowed codes are left out, and losses past `maxLosses` are counted, not kept.
 */
export function runImport(format: Format, settings: LossSettings, run: () => ImportResult): ImportResult {
  try {
    return applyLossSettings(run(), settings)
  } catch (error) {
    if (error instanceof ImportInputError || error instanceof ImportLimitError) throw error
    if (error instanceof RangeError && error.message.includes('stack')) {
      throw new ImportInputError(`Foreign input exceeds the engine tree depth limit of ${MAX_TREE_DEPTH}`, format,
        'too-deep', { cause: error })
    }
    const deep = error instanceof CarveTreeError && error.reason === 'too-deep'
    throw new ImportInputError(error instanceof Error ? error.message : String(error), format, deep ? 'too-deep' : 'invalid-input')
  }
}

/**
 * C2-M-082, C2-T-006, C2-T-079: under `strictLosses` an HTML or BBCode import with an unallowed loss, kept or only
 * counted (C2-H-205), refuses with `CarveRenderError` and returns no tree or source. Of the other formats, only the
 * shared loss of C2-T-085 refuses.
 */
export function refuseStrictLosses(format: Format, settings: LossSettings, result: ImportResult): ImportResult {
  if (settings.strictLosses !== true || (format !== 'html' && format !== 'bbcode' && !EXCESS_CELLS.has(result))) return result
  const losses = result.diagnostics.filter((entry) => entry.channel === 'render-loss')
  if (losses.length + (result.suppressedDiagnostics ?? 0) > 0) throw new CarveRenderError(losses)
  return result
}

/** C2-A-026: foreign parsers can produce deeper trees than the engine can accept. */
/** A hub import reads library HTML, so its findings name no range of the caller's input. */
/** The whitespace reports on an attribute value, which a source format authors as a title. */
export const VALUE_REPORTS = new WeakSet<ImportDiagnostic>()

export function withoutHtmlRanges(diagnostics: ImportDiagnostic[]): ImportDiagnostic[] {
  return diagnostics.filter(entry => entry.code !== 'import-whitespace-normalized' || VALUE_REPORTS.has(entry)).map(entry => {
    if (entry.range === undefined || !entry.code.startsWith('import-')) return entry
    const { range: _range, ...rest } = entry
    return rest
  })
}

export function ensureForeignDepth(root: unknown, format: Format): void {
  const values: unknown[] = [root]
  const depths: number[] = [0]
  while (depths.length > 0) {
    const value = values.pop()
    const depth = depths.pop()!
    if (depth > MAX_TREE_DEPTH) {
      throw new ImportInputError(`Foreign input exceeds the engine tree depth limit of ${MAX_TREE_DEPTH}`, format, 'too-deep')
    }
    if (value === null || typeof value !== 'object') continue
    const children: unknown = Reflect.get(value, 'children') ?? Reflect.get(value, 'childNodes')
    if (Array.isArray(children)) for (const child of children) { values.push(child); depths.push(depth + 1) }
    const content: unknown = Reflect.get(value, 'content')
    if (content !== null && typeof content === 'object') { values.push(content); depths.push(depth + 1) }
  }
}

export interface Context {
  format: Format
  input: string
  /** C2-M-065, C2-M-066: comments and raw elements are kept only with `rawHtml` on. */
  rawHtml?: boolean
  diagnostics: ImportDiagnostic[]
  /** The loss settings `runImport` applies to the result as it is, which the writer may then spell fewer losses for. */
  losses?: LossSettings
  deferred?: DocumentNode['children']
  rootLang?: string
  rootDir?: 'ltr' | 'rtl' | 'auto'
  /** The UTF-8 offset of each UTF-16 offset of `input`, built at the first finding with a range. */
  byteOffsets?: Uint32Array
}

function unitBytes(input: string, at: number): number {
  const code = input.charCodeAt(at)
  if (code < 0x80) return 1
  if (code < 0x800) return 2
  if (code >= 0xd800 && code <= 0xdbff) {
    const next = input.charCodeAt(at + 1)
    return next >= 0xdc00 && next <= 0xdfff ? 4 : 3
  }
  if (code >= 0xdc00 && code <= 0xdfff) {
    const before = input.charCodeAt(at - 1)
    return before >= 0xd800 && before <= 0xdbff ? 0 : 3
  }
  return 3
}

/** The UTF-8 offset of `at`, as `Buffer.byteLength` gives it for the input before `at`; one table per input keeps it linear. */
function byteOffset(context: Context, at: number): number {
  context.byteOffsets ??= byteOffsetTable(context.input)
  return context.byteOffsets[Math.min(Math.max(at, 0), context.input.length)] ?? 0
}

/** The UTF-8 offset of each UTF-16 offset of `input`. */
export function byteOffsetTable(input: string): Uint32Array {
  const table = new Uint32Array(input.length + 1)
  let bytes = 0
  for (let index = 0; index < input.length; index++) {
    bytes += input.charCodeAt(index) < 0x80 ? 1 : unitBytes(input, index)
    table[index + 1] = bytes
  }
  return table
}

/** C2-M-083: the catalog codes of the HTML importer and the import hub's other source formats. */
export type HtmlImportCode = 'import-attribute-dropped' | 'import-carrier-ignored' | 'import-destination-denied' | 'snippet-scope-loss'
  | 'import-element-dropped' | 'import-element-mapped' | 'import-structure-repaired' | 'import-whitespace-normalized'
export type ImportCode = HtmlImportCode

export function finding(context: Context, code: ImportCode, foreignType: string,
  message: string, start?: number, end?: number): ImportDiagnostic {
  const range = start === undefined || end === undefined ? undefined : {
    startOffset: byteOffset(context, start),
    endOffset: byteOffset(context, end),
  }
  // C2-M-020: whitespace normalization changes no visible text.
  const severity = code === 'import-whitespace-normalized' ? 'hint' : 'warning'
  const entry: ImportDiagnostic = { code, severity, channel: 'render-loss', message, foreignType, ...(range ? { range } : {}) }
  context.diagnostics.push(entry)
  return entry
}

export function documentOf(context: Context, children: DocumentNode['children']): DocumentNode {
  return { type: 'document', astVersion: '3.0', children,
    ...(context.rootLang ? { lang: context.rootLang } : {}),
    ...(context.rootDir ? { dir: context.rootDir } : {}),
    extensions: [{ name: 'carve.source', version: '1', required: false, slots: [] },
      { name: 'carve.style', version: '1', required: false, slots: [] }],
    data: { 'carve.source': { format: context.format, locator: { part: 'input' },
      importer: { name: 'carve-import', version: '0.0.0' } } } }
}

export function complete(context: Context, children: DocumentNode['children']): ImportResult {
  const document = documentOf(context, children)
  const settings = context.losses
  if (settings === undefined) {
    // The import writer validates the document before writing it.
    const written = writeForImport(document)
    return { tree: document, source: written.source, diagnostics: [...context.diagnostics, ...written.diagnostics] }
  }
  // C2-H-204, C2-H-205: what `applyLossSettings` keeps of the writer's losses behind those of the import.
  const allowed = new Set(settings.allowLosses ?? [])
  let counted = 0
  for (const entry of context.diagnostics) if (entry.channel === 'render-loss' && !allowed.has(entry.code)) counted++
  const { output, dropped } = writeWithLossBudget(document, { allowed, keep: (settings.maxLosses ?? 100) - counted })
  const result: ImportResult = { tree: document, source: output.source, diagnostics: [...context.diagnostics, ...output.diagnostics] }
  if (dropped > 0) DROPPED.set(result, dropped)
  return result
}

const DROPPED = new WeakMap<ImportResult, number>()

export function attrsOf(entries: Iterable<readonly [string, string]>): Attrs | undefined {
  const attrs: Attrs = {}
  for (const [key, value] of entries) {
    if (key.toLowerCase() === 'id') attrs.id = value
    else if (key.toLowerCase() === 'class') addClasses(attrs, classNames(value))
    else attrs.keyValues = [...(attrs.keyValues ?? []), [key, value]]
  }
  return Object.keys(attrs).length ? attrs : undefined
}

/** C2-M-052 row `class`, C2-A-058: a value that leaves no class gives no `classes`. */
function addClasses(attrs: Attrs, names: string[]): void {
  if (names.length > 0) attrs.classes = [...(attrs.classes ?? []), ...names]
}

// C2-I-030: the writer's key test, so that the importer keeps only a key the writer can spell.
export { isKey } from '../../src/write-attributes.ts'

/** Splits a class attribute at ASCII whitespace (C2-M-052). */
export function classNames(value: string): string[] {
  const names: string[] = []
  let start = -1
  for (let at = 0; at <= value.length; at++) {
    const code = at === value.length ? 32 : value.charCodeAt(at)
    // C2-M-016: ASCII whitespace is space, tab, line feed, form feed and carriage return, not the vertical tab.
    const space = code === 32 || code === 9 || code === 10 || code === 12 || code === 13
    if (space && start >= 0) { names.push(value.slice(start, at)); start = -1 }
    else if (!space && start < 0) start = at
  }
  return names
}

/** C2-M-050: a destination holds no whitespace (C2-I-067), so it is removed at the edges and percent-encoded elsewhere. */
export function spelledUrl(url: string): string {
  return url.replace(/[\t\n\r ]+/gu, (run, at: number) => at === 0 || at + run.length === url.length ? '' : encodeURIComponent(run))
}

export function safeUrl(context: Context, foreignType: string, url: string, start?: number, end?: number): string | undefined {
  if (isUrlAllowed(url)) return spelledUrl(url)
  finding(context, 'import-destination-denied', foreignType, `Denied URL scheme in ${foreignType}`, start, end)
  return undefined
}

/**
 * A link with no destination and no key, as from a denied or missing URL, has no Carve spelling
 * (C2-W-011): it becomes its text, and an image its alternative text, in a span where attributes remain.
 */
export function withDestination(node: Inline): Inline[] {
  if (node.type === 'link' && node.href === undefined && node.key === undefined) return spanOf(node, node.children)
  if (node.type !== 'image' || node.src !== undefined || node.key !== undefined) return [node]
  return spanOf(node, node.alt === undefined || node.alt === '' ? [] : softText(node.alt))
}

/** The span keeps the attributes, the language and the direction of the node it stands for. */
function spanOf(node: Inline, children: Inline[]): Inline[] {
  const { attrs, lang, dir } = node
  if (attrs === undefined && lang === undefined && dir === undefined) return children
  return [{ type: 'span', children, ...(attrs !== undefined ? { attrs } : {}), ...(lang !== undefined ? { lang } : {}),
    ...(dir !== undefined ? { dir } : {}) }]
}

export function text(value: string): Inline { return { type: 'text', value: value.replaceAll('\0', '\ufffd') } }
export function softText(value: string): Inline[] {
  const limit = value.length
  const result: Inline[] = []
  let start = 0
  for (let at = 0; at < limit; at++) {
    if (value[at] !== '\n' && value[at] !== '\r') continue
    if (at > start) result.push(text(value.slice(start, at)))
    result.push({ type: 'soft_break' })
    if (value[at] === '\r' && value[at + 1] === '\n') at++
    start = at + 1
  }
  if (start < limit) result.push(text(value.slice(start, limit)))
  return result
}
export function paragraph(children: Inline[]): Block { return { type: 'paragraph', children: coalesce(children) } }
/** C2-B-197: a block image is one line, so neither a shortcut reference nor an image whose alt text wraps is one. */
export function isBlockImage(children: readonly Inline[]): boolean {
  const only = children.length === 1 ? children[0] : undefined
  return only?.type === 'image' && only.refForm !== 'shortcut' && only.alt?.includes('\n') !== true
}

/** C2-I-002, as the parser's lineEnd: trailing spaces and tabs go, except a space behind an odd run of backslashes. */
function lineEnd(line: string): string {
  let end = line.length
  while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--
  if (end === line.length || line[end] !== ' ') return line.slice(0, end)
  let first = end
  while (first > 0 && line[first - 1] === '\\') first--
  return line.slice(0, (end - first) % 2 === 1 ? end + 1 : end)
}

/** The lines of `value` without the spaces and tabs that a parse removes at their edges (C2-I-002). */
export function lineEdges(value: string): string {
  const lines = value.split('\n')
  return lines.map((line, index) => {
    const start = index === 0 ? line : line.replace(/^[ \t]+/, '')
    return index === lines.length - 1 ? start : lineEnd(start)
  }).join('\n')
}

/** C2-M-050: an alt text is inline content of its paragraph, so it holds no blank line and no space at a line edge. */
export function altLines(value: string): string {
  if (!value.includes('\n')) return value
  const lines = lineEdges(value.replaceAll('\r\n', '\n')).split('\n')
  return lines.filter((line, index) => line !== '' || index === 0 || index === lines.length - 1).join('\n')
}

/** A block image (C2-H-020); a denied destination leaves its alt text as a plain paragraph, or nothing. */
export function imageParagraph(children: Inline[]): Block[] {
  if (isBlockImage(children)) return [{ type: 'paragraph', role: 'image', children }]
  return children.length > 0 ? [paragraph(children)] : []
}
export function coalesce(children: Inline[]): Inline[] {
  const result: Inline[] = []
  for (const child of children) {
    const previous = result[result.length - 1]
    if (child.type === 'text' && previous?.type === 'text') previous.value += child.value
    else result.push(child)
  }
  return result
}

export function list(ordered: boolean, items: ListNode['children'], tight: boolean, start?: number): ListNode {
  const marker: ListNode['marker'] = ordered ? { kind: 'ordered', style: '1', delimiter: '.',
    ...(start !== undefined && start !== 1 ? { start } : {}) }
    : { kind: 'bullet', char: '-' }
  return { type: 'list', children: items, marker, spacing: tight ? 'tight' : 'loose' }
}

export function cell(children: Inline[], header: boolean): TableCellNode {
  return { type: 'table_cell', header, children: [{ type: 'cell_paragraph', children: coalesce(children) }] }
}

export function row(children: TableCellNode[]): TableRowNode { return { type: 'table_row', children } }

export function assertNever(value: never): never { throw new ImportInputError(`Unknown foreign node: ${String(value)}`, 'unknown') }

const EMPTY_BODIES: ReadonlySet<unknown> = new Set(['list_item', 'definition_description'])

/**
 * C2-A-186, C2-W-057: a parsed item or description is never empty; its empty spelling is a marker plus a comment. An
 * empty item of a source format (Markdown, Djot, BBCode) gets the comment a parse of `- %%` gives; HTML does so by C2-M-116.
 */
export function commentEmptyItems<T extends readonly object[]>(nodes: T): T {
  const pending: unknown[] = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    const children: unknown = Reflect.get(node, 'children')
    if (!Array.isArray(children)) continue
    if (children.length === 0 && EMPTY_BODIES.has(Reflect.get(node, 'type'))) {
      children.push({ type: 'comment', form: 'line', value: '' })
    }
    append(pending, children as unknown[])
  }
  return nodes
}
