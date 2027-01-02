// The program of spec/0.2/tooling.md ("Commands" to "Exit codes"), and the engine's upgrade command (C2-T-003).
import { writeFileSync } from 'node:fs'
import { CarveInputError, CarveTreeError, CarveWriteError,
  decodeTree, encodeEnvelope, encodeTree, format, parse, parseWithDiagnostics, renderView,
  type Diagnostic,
  type DocumentNode, type FormatOptions, type Profile, type RenderOptions, write } from '../src/index.ts'
import { renderWithSettings } from '../src/api.ts'
import { readOptions, type Settings } from '../src/options.ts'
import { writerHasLoss } from '../src/write.ts'
import { forEachSlot, type Node } from '../src/ast.ts'
import { pushAll } from '../src/arrays.ts'
import { encodeJson, encodeRenderView } from '../src/ast-json.ts'
import { canWriteUpgrade, ENGINE_01_VERSION, formatRecord, HOST_OPTIONS_NOTICE, needsAttention, recordsInBytes,
  REPORT_SCHEMA_VERSION, type ReportRecord } from '../upgrade/src/index.ts'
import { previewUpgrade as upgrade } from '../upgrade/src/preview.ts'
import { decodeUpgradeBytes } from '../upgrade/src/bytes.ts'
import { importRecord, type Adapter, type Format, type ImportOptions } from '../import/src/index.ts'
import { hasWriterRefusal } from '../import/src/kit.ts'
import { migrateTree, type MigrationResult } from '../migrate/index.ts'
import lintRules from '../data/lint-rules.json' with { type: 'json' }
import { lintSummary, type SummaryFinding } from './lint-summary.ts'
import { FLAGS, type ParsedArgs, UsageError } from './flags.ts'
import { includeRootProblem } from './include-fs.ts'
import { holdsPath } from './same-file.ts'
import { extensionNames, extensionOptions, type Registration, registration } from './standard-extensions.ts'
import { lintWithDiagnostics } from '../lint/lint.ts'
import { fixSource } from './fix.ts'
import { flatten } from '../src/flatten.ts'
import { migrateCaseOnlyReferences } from '../build/engine-0.1/index.js'
import includeTable from '../data/includes.json' with { type: 'json' }
import {
  EXPORT_LOSS_CODES, exportTo, type AnsiExportOptions, type ExportOptions, type ExportTarget, type MarkdownExportOptions,
} from '../src/export/index.ts'
import { utf8Length } from '../src/positions.ts'
import { PROFILES } from '../src/render-tables.ts'
import { CliError, type CliCategory } from './errors.ts'
import { diffFiles, mergeFiles } from './tree-commands.ts'
import { importDirectory } from './import-command.ts'
import { checkIncludedReports, includedPaths, includeEntry, includedTexts, includesOf, importSource, lenientText, nameOf, readBytes, strictText } from './source-input.ts'
export { CliError, classifyCliError, type CliCategory, type CliFailure, INTERNAL_STATUS } from './errors.ts'

/** C2-T-027: the codes of the render-loss channel, which `--allow-loss` takes. */
const LOSS_CODES: ReadonlySet<string> = new Set(lintRules.rules.filter((rule) => rule.channel === 'render-loss').map((rule) => rule.id))

/** The product of the run, held for `--output` (C2-T-003); standard output otherwise (C2-T-014). */
let product: string[] | null = null

function emit(text: string): void {
  if (product === null) process.stdout.write(text)
  else product.push(text)
}

/** C2-T-040: a file of `--write` or a report that cannot be written is `output-unwritable`. */
function writeOut(path: string, text: string): void {
  try { writeFileSync(path, Buffer.from(text, 'utf8')) }
  catch (error) { throw new CliError('output-unwritable', `${path}: ${String(error)}`) }
}

/** C2-X-003: a required extension that `--extensions` registers is known to the reader. */
function tree(text: string): DocumentNode {
  try { return decodeTree(text, undefined, standard.extensions) }
  catch (error) { throw new CliError('ast-json-invalid', error instanceof Error ? error.message : String(error)) }
}

interface LocationIndex {
  bytes: Uint8Array
  starts: number[]
  columns: Map<number, number>
  ascii: boolean
}

function validSecond(first: number, second: number): boolean {
  if (second < 0x80 || second > 0xbf) return false
  if (first === 0xe0) return second >= 0xa0
  if (first === 0xed) return second <= 0x9f
  if (first === 0xf0) return second >= 0x90
  return first !== 0xf4 || second <= 0x8f
}

/** Number of bytes the decoder consumes before it emits one code point or replacement. */
function decodedWidth(bytes: Uint8Array, at: number): number {
  const first = bytes[at]!
  const expected = first >= 0xc2 && first <= 0xdf ? 2 : first >= 0xe0 && first <= 0xef ? 3
    : first >= 0xf0 && first <= 0xf4 ? 4 : 1
  if (expected === 1 || !validSecond(first, bytes[at + 1] ?? 0)) return 1
  let width = 2
  while (width < expected && bytes[at + width]! >= 0x80 && bytes[at + width]! <= 0xbf) width++
  return width
}

function leadingBom(bytes: Uint8Array, at: number, width: number): boolean {
  return at === 0 && width === 3 && bytes[at] === 0xef &&
    bytes[at + 1] === 0xbb && bytes[at + 2] === 0xbf
}

function lineStartsAndAscii(bytes: Uint8Array): { starts: number[], ascii: boolean } {
  const starts = [0]
  let ascii = true
  for (let at = 0; at < bytes.length; at++) {
    if (bytes[at] === 0x0a) starts.push(at + 1)
    if (bytes[at]! >= 0x80) ascii = false
  }
  return { starts, ascii }
}

/** C2-T-019: index line starts and only the columns the reports request. */
export function locationIndex(input: string | Uint8Array, requested: ReadonlySet<number>): LocationIndex {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input
  const { starts, ascii } = lineStartsAndAscii(bytes)
  const columns = new Map<number, number>()
  if (ascii || requested.size === 0) return { bytes, starts, columns, ascii }
  let column = 1
  for (let at = 0; at < bytes.length;) {
    if (requested.has(at)) columns.set(at, column)
    const first = bytes[at]!
    if (first === 0x0a) {
      column = 1
      at++
      continue
    }
    // A decoder replaces one malformed UTF-8 prefix with one code point. An offset inside
    // that prefix includes the replacement, just as decoding a sliced prefix does.
    const width = decodedWidth(bytes, at)
    for (let step = 1; step < width; step++) if (requested.has(at + step)) columns.set(at + step, column + 1)
    if (!leadingBom(bytes, at, width)) column++
    at += width
  }
  // location() clamps a reported offset beyond EOF, so keep EOF available even when no
  // diagnostic asked for that exact offset.
  columns.set(bytes.length, column)
  return { bytes, starts, columns, ascii }
}

export function location<T extends Pick<Diagnostic, 'range'>>(
  index: LocationIndex, entry: T,
): { line: number, column: number } | null {
  if (entry.range === undefined) return null
  const offset = Math.min(entry.range.startOffset, index.bytes.length)
  let low = 0
  let high = index.starts.length
  while (low + 1 < high) {
    const middle = (low + high) >>> 1
    if (index.starts[middle]! <= offset) low = middle
    else high = middle
  }
  if (index.ascii) return { line: low + 1, column: offset - index.starts[low]! + 1 }
  const column = index.columns.get(offset)
  if (column === undefined) throw new Error(`diagnostic position ${offset} was not indexed`)
  return { line: low + 1, column }
}

function indexFor(entry: Diagnostic, own: LocationIndex, included: Map<string, LocationIndex>,
  requested: Map<string | undefined, Set<number>>): LocationIndex {
  if (entry.file === undefined) return own
  let index = included.get(entry.file)
  if (index === undefined) {
    index = locationIndex(includedTexts.get(entry.file) ?? '', requested.get(entry.file) ?? new Set())
    included.set(entry.file, index)
  }
  return index
}

/** C2-T-019: `FILE:LINE:COLUMN: SEVERITY CODE MESSAGE`, or `FILE: SEVERITY CODE MESSAGE` with no range. */
function diagnosticLine(display: string, entry: Diagnostic, own: LocationIndex,
  included: Map<string, LocationIndex>, requested: Map<string | undefined, Set<number>>): string {
  const index = indexFor(entry, own, included, requested)
  const place = location(index, entry)
  const head = `${entry.file ?? display}${place === null ? '' : `:${place.line}:${place.column}`}`
  const chain = entry.includedBy?.map((part) => {
    const siteIndex = part.file === undefined ? own : indexFor({ ...entry, file: part.file }, own, included, requested)
    const site = location(siteIndex, { ...entry, range: part.range })
    return `${part.file ?? display}${site === null ? '' : `:${site.line}:${site.column}`}`
  }).join(' > ')
  return `${head}: ${entry.severity} ${entry.code} ${entry.message}${chain ? ` (included from ${chain})` : ''}\n`
}

function requestedOffsets(entries: readonly Diagnostic[]): Map<string | undefined, Set<number>> {
  const requested = new Map<string | undefined, Set<number>>()
  const add = (file: string | undefined, range: Diagnostic['range']): void => {
    if (range === undefined) return
    let offsets = requested.get(file)
    if (offsets === undefined) { offsets = new Set(); requested.set(file, offsets) }
    offsets.add(range.startOffset)
  }
  for (const entry of entries) {
    add(entry.file, entry.range)
    for (const part of entry.includedBy ?? []) add(part.file, part.range)
  }
  return requested
}

function lines(display: string, input: string | Uint8Array, entries: readonly Diagnostic[]): string {
  if (entries.length === 0) return ''
  const requested = requestedOffsets(entries)
  const own = locationIndex(input, requested.get(undefined) ?? new Set())
  const included = new Map<string, LocationIndex>()
  return entries.map((entry) => diagnosticLine(display, entry, own, included, requested)).join('')
}

/** C2-T-020: an entry with `line` and `column` added where it has a range. */
function located(input: string | Uint8Array, entries: readonly Diagnostic[]): object[] {
  if (entries.length === 0) return []
  const requested = requestedOffsets(entries)
  const own = locationIndex(input, requested.get(undefined) ?? new Set())
  const included = new Map<string, LocationIndex>()
  return entries.map((entry) => {
    const place = location(indexFor(entry, own, included, requested), entry)
    const includedBy = entry.includedBy?.map((part) => {
      const index = part.file === undefined ? own : indexFor({ ...entry, file: part.file }, own, included, requested)
      const site = location(index, { ...entry, range: part.range })
      return { ...part, ...(site ?? {}) }
    })
    return { ...entry, ...(place ?? {}), ...(includedBy === undefined ? {} : { includedBy }) }
  })
}

/** What one file adds to the reports of the run (C2-T-021, C2-T-022). */
interface FileResult {
  status: number
  diagnostics?: object
  losses?: object
  includes?: object
}

/** A failure of status 1 ends its file and the run goes on (C2-T-017). */
class FileFailure extends Error {
  readonly category: CliCategory
  readonly result: FileResult
  readonly details: string
  constructor(category: CliCategory, message: string, result: FileResult, details = '') {
    super(message)
    this.category = category
    this.result = result
    this.details = details
  }
}

/**
 * C2-W-134: a writer refusal ends its file; the entries of the refusal that are no loss follow the category line as
 * C2-T-019 lines.
 */
function writerRefusal(display: string, bytes: Uint8Array, error: CarveWriteError): FileFailure {
  const losses = error.diagnostics.filter((entry) => writerHasLoss([entry])).map((entry) => `${entry.code} at ${entry.path || '/'}`)
  const others = error.diagnostics.filter((entry) => !writerHasLoss([entry]))
  return new FileFailure('writer-refused', `${display}: ${losses.join(', ')}`, { status: 1 },
    lines(display, bytes, others))
}

const NO_EXTENSIONS: Registration = { extensions: [], renderers: {} }

/** The standard extensions of `--extensions` for the run (C2-T-010). */
let standard = NO_EXTENSIONS

/** C2-T-010: the options the flags of the command set; `--extensions` gives the registrations of the standard extensions. */
function options(args: ParsedArgs): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const flag of FLAGS) {
    const value = args.values[flag.name]
    if (flag.option !== undefined && flag.option !== 'extensions' && flag.commands.includes(args.command) && value !== undefined) {
      result[flag.option] = value
    }
  }
  if (standard.extensions.length > 0) result['extensions'] = standard.extensions
  if (Object.keys(standard.renderers).length > 0) result['renderers'] = standard.renderers
  return result
}

/** The `extensions` option of a parse, where `--extensions` registers any. */
function registered(): { extensions?: Registration['extensions'] } {
  return standard.extensions.length > 0 ? { extensions: standard.extensions } : {}
}

function standardExtensions(args: ParsedArgs): Registration {
  if (args.values['extensions'] === undefined && args.values['extension-options'] === undefined) return NO_EXTENSIONS
  const names = args.values['extensions'] === undefined ? [] : extensionNames(args.values['extensions'])
  return registration(names, extensionOptions(args.values['extension-options'], names), args.command === 'render')
}

function allowedLosses(args: ParsedArgs): ReadonlySet<string> {
  const names = (args.values['allow-loss'] as string[] | undefined) ?? []
  const exporting = args.values['to'] !== undefined && args.values['to'] !== 'html'
  for (const name of names) {
    if (!LOSS_CODES.has(name) && !(exporting && EXPORT_LOSS_CODES.some((code) => code === name))) {
      throw new UsageError(`${name} is no code of the render-loss channel`)
    }
  }
  return new Set(names)
}

/** C2-T-025, C2-T-027, C2-T-029: the losses of a file, its retained ones and the number held back. */
function lossesOf(args: ParsedArgs, entries: readonly Diagnostic[]): { losses: Diagnostic[], retained: Diagnostic[], suppressed: number } {
  const allowed = allowedLosses(args)
  const losses = entries.filter((entry) => entry.channel === 'render-loss' && !allowed.has(entry.code))
  const limit = (args.values['max-render-losses'] as number | undefined) ?? 100
  const retained = losses.slice(0, limit)
  if (args.values['strict-losses'] === true) for (const entry of retained) entry.severity = 'error'
  return { losses, retained, suppressed: losses.length - retained.length }
}

/** `render --strict` counts parse entries even though C2-T-025 writes only retained losses on stderr. */
function strictEntries(entries: readonly Diagnostic[], retainedLosses: readonly Diagnostic[]): Diagnostic[] {
  const retained = new Set(retainedLosses)
  return entries.filter((entry) => entry.channel !== 'render-loss' || retained.has(entry))
}

let rawHtmlEscaped = false

/** `render --to markdown|plain|ansi`: the export of the file, with the loss gate of `render`. */
function exportSettings(args: ParsedArgs, target: ExportTarget): MarkdownExportOptions & AnsiExportOptions {
  // C2-T-029: the command caps the losses itself, after the allow list.
  const settings: MarkdownExportOptions & AnsiExportOptions = { maxLosses: Number.MAX_SAFE_INTEGER }
  if (args.values['smart-typography'] !== undefined) settings.smartTypography = args.values['smart-typography'] as boolean
  // C2-H-209: the Markdown export reads it, and the plain-text and ANSI exports refuse it with the category usage.
  if (args.values['heading-shift'] !== undefined) settings.headingShift = args.values['heading-shift'] as number
  if (args.values['url-policy'] !== undefined) settings.urlPolicy = args.values['url-policy'] as NonNullable<ExportOptions['urlPolicy']>
  if (args.values['profile'] !== undefined) settings.profile = args.values['profile'] as NonNullable<ExportOptions['profile']>
  if (target === 'markdown' && args.values['social'] !== undefined) settings.social = args.values['social'] as NonNullable<MarkdownExportOptions['social']>
  if (target === 'markdown' && args.values['roundtrip'] !== undefined) settings.roundtrip = args.values['roundtrip'] as boolean
  if (target === 'ansi' && args.values['color'] !== undefined) settings.useColors = args.values['color'] as boolean
  const { extensions } = registered()
  if (extensions !== undefined) settings.extensions = extensions
  return settings
}

/** A source-profile limit applies before parsing, including for a non-HTML export. */
function checkExportProfileLength(source: string, args: ParsedArgs): void {
  const profile = args.values['profile'] as Profile | undefined
  if (profile === undefined) return
  const limit = PROFILES.get(profile)?.maxLength ?? -1
  if (limit >= 0 && utf8Length(source) > limit) throw new CarveInputError(profile, limit)
}

function headingIdsOf(args: ParsedArgs): Pick<RenderOptions, 'headingIds'> {
  const headingIds = args.values['heading-ids'] as RenderOptions['headingIds']
  return headingIds === undefined ? {} : { headingIds }
}

function exportFile(path: string, display: string, bytes: Uint8Array, args: ParsedArgs, target: ExportTarget): FileResult {
  if (args.values['id-prefix'] !== undefined) throw new UsageError('--id-prefix is only an option of HTML render')
  const fromAst = args.values['from-ast'] === true
  const source = fromAst ? '' : lenientText(bytes)
  if (!fromAst) checkExportProfileLength(source, args)
  // The export resolves with the heading ids of this parse (C2-H-022), as `render` does.
  const parsed = fromAst ? null : parseWithDiagnostics(bytes, { ...includesOf(path, args), ...registered(), ...headingIdsOf(args) })
  const document = parsed === null ? tree(strictText(path, bytes)) : parsed.tree
  checkIncludedReports(args)
  const settings = exportSettings(args, target)
  const result = exportTo(target, document, settings)
  const entries = [...(parsed?.diagnostics ?? []), ...result.diagnostics]
  const { losses, retained, suppressed } = lossesOf(args, entries)
  const strict = strictEntries(entries, retained)
  const locationSource = fromAst ? '' : bytes
  const file: FileResult = { status: 0, losses: { file: display,
    diagnostics: located(locationSource, retained), suppressed } }
  if (args.values['report-includes'] !== undefined) file.includes = includeEntry(display, document)
  const strictLosses = args.values['strict-losses'] === true && losses.length > 0
  if (strictLosses) process.stderr.write(`carve[render-loss]: ${display}: ${losses.length} render losses under --strict-losses\n`)
  if (retained.length > 0) process.stderr.write(lines(display, locationSource, retained))
  if (strictLosses) return { ...file, status: 1 }
  file.status = strictStatus(args, strict)
  emit(result.output)
  return file
}

// C2-T-026: the CLI applies its allow list before strict losses and the cap.
const UNLIMITED = { strictLosses: false, maxLosses: Number.MAX_SAFE_INTEGER }
let defaultRenderSettings: Settings | undefined

function renderSettings(args: ParsedArgs, includeOptions: ReturnType<typeof includesOf>): Settings {
  // Only the defaults are independent of flags, extension registrations and the input file's include root.
  if (includeOptions.includes === undefined && Object.keys(args.values).length === 0) {
    return defaultRenderSettings ??= readOptions(UNLIMITED, 'render')
  }
  return readOptions({ ...options(args), ...includeOptions, ...UNLIMITED }, 'render')
}

function renderFile(path: string, display: string, bytes: Buffer, args: ParsedArgs): FileResult {
  const fromAst = args.values['from-ast'] === true
  const input = fromAst ? tree(strictText(path, bytes)) : bytes
  // The ASCII opener can be checked before decoding, even in malformed UTF-8.
  const includeOptions = !fromAst && bytes.includes('{{')
    ? includesOf(path, args) : {}
  const settings = renderSettings(args, includeOptions)
  let escaped = false
  const result = renderWithSettings(input, { ...settings, onRawEscaped: () => { escaped = true } })
  const { losses, retained, suppressed } = lossesOf(args, result.diagnostics)
  const strict = strictEntries(result.diagnostics, retained)
  const locationSource = fromAst ? '' : bytes
  const file: FileResult = { status: 0, losses: { file: display,
    diagnostics: located(locationSource, retained), suppressed } }
  if (args.values['report-includes'] !== undefined) {
    // The heading ids decide which section an include takes, and with it the files it reads.
    const document = fromAst ? input as DocumentNode
      : parseWithDiagnostics(bytes, { ...includeOptions, ...registered(), ...headingIdsOf(args) }).tree
    file.includes = includeEntry(display, document)
  }
  checkIncludedReports(args)
  const strictLosses = args.values['strict-losses'] === true && losses.length > 0
  if (strictLosses) process.stderr.write(`carve[render-loss]: ${display}: ${losses.length} render losses under --strict-losses\n`)
  if (retained.length > 0) process.stderr.write(lines(display, locationSource, retained))
  if (strictLosses) return { ...file, status: 1 }
  file.status = strictStatus(args, strict)
  rawHtmlEscaped ||= escaped
  emit(`${result.html}\n`)
  return file
}

/** C2-T-003: `--strict` fails a file that wrote an entry, and still writes its output. */
function strictStatus(args: ParsedArgs, written: readonly Diagnostic[]): number {
  return args.values['strict'] === true && written.length > 0 ? 1 : 0
}

/** `--no-positions` removes node positions while retaining the authored use in view-only origin metadata. */
function omitViewPositions(document: DocumentNode): void {
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    delete node.pos
    delete node.segments
    forEachSlot(node, (nodes) => { pushAll(pending, nodes) }, undefined, document.extensions)
  }
}

function astFile(path: string, display: string, bytes: Uint8Array, args: ParsedArgs): FileResult {
  const includes = includesOf(path, args)
  if (args.values['view'] === 'render') {
    const view = renderView(bytes, { ...includes, ...registered() })
    checkIncludedReports(args)
    if (args.values['positions'] === false) omitViewPositions(view)
    emit(`${encodeRenderView(view)}\n`)
    return { status: 0, includes: includeEntry(display, view) }
  }
  const document = parse(bytes, { positions: args.values['positions'] !== false, ...includes, ...registered() })
  checkIncludedReports(args)
  emit(`${args.values['envelope'] === true ? encodeEnvelope(document) : encodeTree(document)}\n`)
  return { status: 0, includes: includeEntry(display, document) }
}

/** C2-W-100: the first line that changes, and its old and new text; a missing line is its prefix alone. */
function firstChange(display: string, before: string, after: string): string {
  const oldLines = linesWithEndings(before)
  const newLines = linesWithEndings(after)
  let at = 0
  while (at < oldLines.length && oldLines[at]?.raw === newLines[at]?.raw) at++
  const side = (prefix: string, line: string | undefined): string => (line === undefined ? prefix : `${prefix} ${line}`)
  return `${display}:${at + 1}\n${side('-', oldLines[at]?.body)}\n${side('+', newLines[at]?.body)}\n`
}

function linesWithEndings(text: string): { raw: string, body: string }[] {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? []
  return lines.map((raw) => ({ raw, body: raw.replace(/\r?\n$/, '') }))
}

function unified(display: string, before: string, after: string): string {
  const left = patchSide('-', before)
  const right = patchSide('+', after)
  return `--- a/${display}\n+++ b/${display}\n@@ -${left.range} +${right.range} @@\n${left.text}${right.text}`
}

/** One side of a hunk that holds the whole file: its range and its lines. An empty file is the range `0,0`. */
function patchSide(mark: '-' | '+', text: string): { range: string, text: string } {
  if (text === '') return { range: '0,0', text: '' }
  const closed = text.endsWith('\n')
  const lines = (closed ? text.slice(0, -1) : text).split('\n')
  return { range: `1,${lines.length}`, text: `${lines.map((line) => `${mark}${line}\n`).join('')}${closed ? '' : '\\ No newline at end of file\n'}` }
}

function formatted(path: string, bytes: Uint8Array, args: ParsedArgs): { before: string, after: string } {
  const settings = options(args) as FormatOptions
  if (args.values['from-ast'] === true) {
    const text = strictText(path, bytes)
    return { before: text, after: write(tree(text), { alignTables: settings.alignTables === true, ...registered() }) }
  }
  const before = lenientText(bytes)
  return { before, after: format(before, settings) }
}

function fmtFile(path: string, display: string, bytes: Uint8Array, args: ParsedArgs): FileResult {
  let result: { before: string, after: string }
  try { result = formatted(path, bytes, args) }
  catch (error) {
    if (!(error instanceof CarveWriteError)) throw error
    throw writerRefusal(display, bytes, error)
  }
  return { status: fmtOutput(path, display, result.before, result.after, args) }
}

function fmtOutput(path: string, display: string, before: string, after: string, args: ParsedArgs): number {
  const changed = before !== after
  const check = args.values['check'] === true
  const diff = args.values['diff'] === true
  if (check && changed && !diff) emit(firstChange(display, before, after))
  if (diff && changed) emit(unified(display, before, after))
  if (args.values['write'] === true && changed) writeOut(path, after)
  if (!check && !diff && args.values['write'] !== true) emit(after)
  return (check || diff) && changed ? 1 : 0
}

/** C2-T-031: status 1 for an entry of severity warning or error; with `--strict`, for any entry (C2-T-003). */
function lintStatus(entries: readonly Diagnostic[], args: ParsedArgs): number {
  if (args.values['strict'] === true) return strictStatus(args, entries)
  return entries.some((entry) => entry.severity === 'warning' || entry.severity === 'error') ? 1 : 0
}

/** `--ignore`: the entries of a file whose id, or for the entry file its name, is listed (C2-T-003). */
function notIgnored(display: string, entries: readonly Diagnostic[], args: ParsedArgs): Diagnostic[] {
  const ignored = new Set((args.values['ignore'] as string[] | undefined) ?? [])
  return ignored.size === 0 ? [...entries] : entries.filter((entry) => !ignored.has(entry.file ?? display))
}

type LintSettings = { rules?: Record<string, 'on' | 'off'>, platforms?: string[] }

/** `--fix`: the source with each documented replacement (cli/fix.ts), written back or to the product. */
function fixed(path: string, display: string, source: string, settings: LintSettings, args: ParsedArgs): string {
  const result = fixSource(source, { ...settings, ...includesOf(path, args) } as Parameters<typeof fixSource>[1])
  const applied = Object.entries(result.applied)
  if (applied.length > 0) {
    const counts = applied.map(([rule, count]) => `${rule} ${count}`).join(', ')
    process.stderr.write(`${display}: fixed ${counts}\n`)
  }
  if (args.values['write'] !== true) emit(result.output)
  else if (result.output !== source) writeOut(path, result.output)
  return result.output
}

function lintFile(path: string, display: string, bytes: Uint8Array, args: ParsedArgs): FileResult {
  const settings = options(args) as LintSettings
  const fix = args.values['fix'] === true
  const source = fix ? fixed(path, display, lenientText(bytes), settings, args) : lenientText(bytes)
  const result = lintWithDiagnostics(source, { ...settings, ...includesOf(path, args) } as Parameters<typeof lintWithDiagnostics>[1])
  const entries = notIgnored(display, result.diagnostics, args)
  const text = args.values['llms'] === true ? '' : lines(display, source, entries)
  // With `--fix` and no `--write` the product is the source, so the entries go to standard error.
  if (fix && args.values['write'] !== true) process.stderr.write(text)
  else if (args.values['json'] !== true && args.values['llms'] !== true) emit(text)
  return { status: lintStatus(entries, args),
    diagnostics: { file: display, diagnostics: located(source, entries), suppressed: result.suppressedDiagnostics } }
}

/** The codes of the causes that leave an include unexpanded (C2-N-061). */
const INCLUDE_CAUSES: ReadonlySet<string> = new Set(includeTable.causes.map((cause) => cause.code))

/** `flatten` (C2-T-003): the expanded tree as one Carve file; an include that did not expand refuses the file. */
function flattenFile(path: string, display: string, bytes: Uint8Array, args: ParsedArgs): FileResult {
  const result = parseWithDiagnostics(bytes, includesOf(path, args))
  const failures = result.diagnostics.filter((entry) => INCLUDE_CAUSES.has(entry.code))
  if (failures.length > 0) {
    throw new FileFailure('include-unresolved', `${display}: ${failures.length} includes did not expand`,
      { status: 1 }, lines(display, bytes, failures))
  }
  let flat: ReturnType<typeof flatten>
  try { flat = flatten(result.tree) }
  catch (error) {
    if (error instanceof CarveWriteError) throw writerRefusal(display, bytes, error)
    // C2-T-048, C2-A-171: each included file counts its levels from 0, and one file has no place for the sum of them.
    if (error instanceof CarveTreeError && error.reason === 'too-deep') {
      throw new FileFailure('flatten-changed', `${display}: one file would render differently; the included files together are nested deeper than one file can be`, { status: 1 })
    }
    throw error
  }
  if (!flat.same) {
    throw new FileFailure('flatten-changed', `${display}: one file would render differently; a footnote, reference or abbreviation key is defined in more than one file`, { status: 1 })
  }
  emit(flat.source)
  return { status: 0 }
}

/** C2-T-032: the entries of the parse channel, status 0 whatever they report. */
function diagnosticsFile(path: string, display: string, bytes: Uint8Array, args: ParsedArgs): FileResult {
  const result = parseWithDiagnostics(bytes, includesOf(path, args))
  checkIncludedReports(args)
  const entries = result.diagnostics.filter((entry) => entry.channel === 'parse')
  if (args.values['json'] !== true) emit(lines(display, bytes, entries))
  const report = { file: display, diagnostics: located(bytes, entries), suppressed: result.suppressedDiagnostics }
  return { status: 0, diagnostics: report, includes: includeEntry(display, result.tree) }
}

function importOptions(args: ParsedArgs, allowed: ReadonlySet<string>): ImportOptions {
  return { from: args.values['from'] as Format, strictLosses: args.values['strict-losses'] === true,
      ...(args.values['raw-html'] === true ? { rawHtml: true } : {}),
      ...(args.values['list-table'] === true ? { listTable: true } : {}),
      ...(args.values['math'] === true ? { math: true } : {}),
      ...(args.values['highlight'] === true ? { highlight: true } : {}),
      ...(args.values['superscript'] === true ? { superscript: true } : {}),
      allowLosses: [...allowed], maxLosses: (args.values['max-render-losses'] as number | undefined) ?? 100,
      ...(args.values['adapter'] !== undefined ? { adapter: args.values['adapter'] as Adapter } : {}) }
}

/** C2-T-033 to C2-T-035: the importer, with the loss gate of `render`. */
function importFile(display: string, bytes: Uint8Array, args: ParsedArgs): FileResult {
  const input = importSource(bytes, args.values['from'] === 'bbcode')
  const strict = args.values['strict-losses'] === true
  const allowed = allowedLosses(args)
  let result: ReturnType<typeof importRecord>
  try {
    result = importRecord(input, importOptions(args, allowed))
  } catch (error) {
    if (error instanceof CarveTreeError) throw new FileFailure('import-tree-invalid', `${display}: ${error.message}`, { status: 1 })
    throw error
  }
  const { losses, retained, suppressed } = lossesOf(args, result.diagnostics)
  const totalSuppressed = suppressed + (result.suppressedDiagnostics ?? 0)
  const file: FileResult = { status: 0, losses: { file: display, diagnostics: located(input, retained), suppressed: totalSuppressed } }
  const others = result.diagnostics.filter((entry) => entry.channel !== 'render-loss' && entry.channel !== 'import-assessment')
  // C2-T-034: without --strict-losses only a writer-refused entry (C2-W-133) left after --allow-loss fails the file.
  const failure = strict && losses.length + totalSuppressed > 0 ? 'render-loss' : hasWriterRefusal(result) ? 'writer-refused' : null
  if (failure !== null) process.stderr.write(`carve[${failure}]: ${display}: the import lost content\n`)
  process.stderr.write(lines(display, input, [...others, ...retained]))
  if (failure !== null) return { ...file, status: 1 }
  emit(result.source)
  return file
}

/** C2-T-036: the migrated tree, and each entry of the record as a line on standard error. */
function migrateFile(path: string, display: string, bytes: Uint8Array): FileResult {
  const text = strictText(path, bytes)
  let result: MigrationResult
  try { result = migrateTree(JSON.parse(text) as unknown) }
  catch (error) { throw new CliError('ast-json-invalid', error instanceof Error ? error.message : String(error)) }
  process.stderr.write(lines(display, text, result.diagnostics))
  emit(`${result.envelope === undefined ? encodeTree(result.tree) : encodeJson(result.envelope)}\n`)
  return { status: 0 }
}

function upgradeSource(display: string, bytes: Uint8Array): string {
  try { return decodeUpgradeBytes(bytes) }
  catch (error) { throw new CliError('input-unreadable', `${display}: ${error instanceof Error ? error.message : String(error)}`) }
}

/**
 * `--migrate`, the `fmt --migrate` of 0.1: a cross-reference or reference label that misses its target only by
 * case is respelled in the 0.1 source when exactly one target matches it, before the upgrade reads it.
 */
function caseReferences(source: string): { source: string, records: ReportRecord[] } {
  const respelled: string = migrateCaseOnlyReferences(source)
  if (respelled === source) return { source, records: [] }
  const before = source.split('\n')
  const after = respelled.split('\n')
  const records: ReportRecord[] = []
  for (let line = 0; line < before.length; line++) {
    if (before[line] === after[line]) continue
    records.push({ entry: 'case-reference', class: 'rewrite', line: line + 1,
      message: 'a reference that missed its target only by case is respelled to that target' })
  }
  return { source: respelled, records }
}

/** The line starts of `text`, in UTF-16 units. */
function lineStarts(text: string): number[] {
  const starts = [0]
  for (let index = text.indexOf('\n'); index >= 0; index = text.indexOf('\n', index + 1)) starts.push(index + 1)
  return starts
}

/**
 * `--migrate` respells within lines, so a range into the respelled source maps back to the input line by line: exactly on
 * a line it left alone, and to the whole line on a line it respelled.
 */
function rangesInInput(original: string, respelled: string, records: readonly ReportRecord[]): ReportRecord[] {
  if (original === respelled) return [...records]
  const from = lineStarts(respelled)
  const to = lineStarts(original)
  const lineOf = (offset: number): number => {
    let low = 0
    let high = from.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if ((from[middle] ?? 0) <= offset) low = middle
      else high = middle - 1
    }
    return low
  }
  const lineText = (text: string, starts: readonly number[], line: number): string =>
    text.slice(starts[line] ?? text.length, (starts[line + 1] ?? text.length + 1) - 1)
  const map = (offset: number, end: boolean): number => {
    const line = lineOf(offset)
    const start = to[line] ?? original.length
    if (offset === from[line]) return start
    const text = lineText(original, to, line)
    if (lineText(respelled, from, line) === text) return start + offset - (from[line] ?? 0)
    return end ? start + text.length : start
  }
  return records.map((record) => record.range === undefined ? record : {
    ...record, range: { startOffset: map(record.range.startOffset, false), endOffset: map(record.range.endOffset, true) },
  })
}

function upgraded(original: string, args: ParsedArgs): ReturnType<typeof upgrade> {
  const migrated = args.values['migrate'] === true ? caseReferences(original) : { source: original, records: [] }
  const result = upgrade(migrated.source, (args.values['registered-extension'] as ('wikilinks' | 'samp')[] | undefined) ?? [])
  const records = recordsInBytes(original, rangesInInput(original, migrated.source, result.records))
  return { ...result, changed: result.output !== original, records: [...migrated.records, ...records] }
}

/** Writes the file or the output; a result the HTML check blocks leaves the file as it is. */
function emitUpgrade(path: string, display: string, result: ReturnType<typeof upgrade>, args: ParsedArgs): void {
  if (args.values['check'] === true && args.values['write'] !== true) return
  const blocked = !canWriteUpgrade(result)
  const quiet = args.values['json'] === true
  if (blocked && args.values['force'] === true && args.values['check'] !== true) {
    process.stderr.write('carve: --force cannot override the HTML check\n')
  }
  if (args.values['write'] !== true) {
    if (!quiet) emit(result.output)
  } else if (!blocked) {
    if (result.changed) writeOut(path, result.output)
  } else if (!quiet) process.stderr.write(`carve: ${display} not written: its HTML would change\n`)
}

/** The upgrade command of the reference engine (C2-T-003, UPGRADING.md). */
function upgradeFile(path: string, display: string, bytes: Uint8Array, args: ParsedArgs): FileResult {
  const result = upgraded(upgradeSource(display, bytes), args)
  emitUpgrade(path, display, result, args)
  if (args.values['json'] !== true) for (const entry of result.records) process.stderr.write(`${formatRecord(display, entry)}\n`)
  return { status: needsAttention(result) || (args.values['check'] === true && result.changed) ? 1 : 0,
    diagnostics: { file: display, changed: result.changed, check: result.check, records: result.records } }
}

function executeFile(path: string, args: ParsedArgs): FileResult {
  const bytes = readBytes(path)
  const display = nameOf(path)
  switch (args.command) {
    case 'render': {
      const target = args.values['to'] as ExportTarget | 'html' | undefined
      return target === undefined || target === 'html' ? renderFile(path, display, bytes, args) : exportFile(path, display, bytes, args, target)
    }
    case 'ast': return astFile(path, display, bytes, args)
    case 'fmt': return fmtFile(path, display, bytes, args)
    case 'diagnostics': return diagnosticsFile(path, display, bytes, args)
    case 'lint':
    case 'fix': return lintFile(path, display, bytes, args)
    case 'upgrade': return upgradeFile(path, display, bytes, args)
    case 'migrate-ast': return migrateFile(path, display, bytes)
    case 'import': return importFile(display, bytes, args)
    case 'flatten': return flattenFile(path, display, bytes, args)
    case 'diff': throw new UsageError('diff takes two files')
    case 'merge': throw new UsageError('merge takes three files')
  }
}

/** C2-T-015, C2-T-023: one JSON document for the run, on standard error for `-`. */
function report(destination: unknown, value: unknown): void {
  if (typeof destination !== 'string') return
  const json = `${JSON.stringify(value, null, 2)}\n`
  if (destination === '-') process.stderr.write(json)
  else writeOut(destination, json)
}

interface Collected {
  diagnostics: object[]
  losses: object[]
  includes: object[]
}

function collect(into: Collected, result: FileResult): void {
  if (result.diagnostics !== undefined) into.diagnostics.push(result.diagnostics)
  if (result.losses !== undefined) into.losses.push(result.losses)
  if (result.includes !== undefined) into.includes.push(result.includes)
}

function emitLintSummary(collected: Collected, fileCount: number): void {
  const records = collected.diagnostics as { file: string, diagnostics: SummaryFinding[] }[]
  const multiFile = fileCount > 1
  const findings = records.flatMap((record) => record.diagnostics.map((entry) => ({
    ...entry, ...(entry.file === undefined && !multiFile ? {} : { file: entry.file ?? record.file }),
  })))
  emit(`${lintSummary(findings)}\n`)
}

function finishRun(args: ParsedArgs, collected: Collected, fileCount: number): void {
  report(args.values['report-includes'], { files: collected.includes })
  report(args.values['report-losses'], { files: collected.losses })
  if (args.command === 'upgrade' && args.values['json'] !== true) {
    process.stderr.write(`${HOST_OPTIONS_NOTICE.entry} report: ${HOST_OPTIONS_NOTICE.message}\nread with the 0.1 engine ${ENGINE_01_VERSION}\n`)
  }
  if (args.command === 'lint' && args.values['llms'] === true) emitLintSummary(collected, fileCount)
  if (args.values['json'] !== true) return
  const output = args.command === 'upgrade'
    ? { schemaVersion: REPORT_SCHEMA_VERSION, engine01: ENGINE_01_VERSION, notices: [HOST_OPTIONS_NOTICE], files: collected.diagnostics }
    : { files: collected.diagnostics }
  emit(`${JSON.stringify(output, null, 2)}\n`)
}

/** C2-T-011, C2-T-017: the files in order; a failure of status 2 stops the run, one of status 1 ends its file. */
export function run(args: ParsedArgs): number {
  if (args.command === 'merge') return mergeFiles(args)
  if (args.command === 'diff') return diffFiles(args)
  if (args.command === 'import' && typeof args.values['directory'] === 'string') return importDirectory(args)
  const root = args.values['include-root']
  const problem = typeof root === 'string' ? includeRootProblem(root) : null
  if (problem !== null) throw new CliError('usage', problem)
  const files = args.files.length === 0 ? ['-'] : args.files
  includedTexts.clear()
  includedPaths.clear()
  rawHtmlEscaped = false
  standard = standardExtensions(args)
  const collected: Collected = { diagnostics: [], losses: [], includes: [] }
  const output = args.values['output']
  product = typeof output === 'string' ? [] : null
  const hadProduct: boolean[] = []
  let status = 1
  try {
    status = runFiles(files, args, collected, hadProduct)
    return status
  } finally {
    // C2-H-052: a failure behind a file does not take back what that file wrote.
    if (rawHtmlEscaped) process.stderr.write('carve: raw HTML escaped; pass --raw-html to allow it\n')
    // C2-T-017: what the files before a failure produced stays written; a failed run that produced nothing keeps the file.
    const held = product
    product = null
    // C2-T-053: an input that the run has no result for stays.
    if (held !== null && typeof output === 'string' && (status === 0 || held.length > 0)
      && !holdsPath(files.filter((_, at) => hadProduct[at] !== true), output)) writeOut(output, held.join(''))
  }
}

function runFile(file: string, args: ParsedArgs): FileResult {
  try { return executeFile(file, args) }
  catch (error) {
    if (!(error instanceof FileFailure)) throw error
    process.stderr.write(`carve[${error.category}]: ${error.message}\n`)
    if (error.details !== '') process.stderr.write(error.details)
    return error.result
  }
}

/** Runs `files` in order; `hadProduct` takes for each one that did not stop the run whether it added to the product. */
function runFiles(files: readonly string[], args: ParsedArgs, collected: Collected, hadProduct: boolean[]): number {
  let status = 0
  try {
    for (const file of files) {
      const before = product?.length
      const result = runFile(file, args)
      hadProduct.push(product?.length !== before)
      collect(collected, result)
      status = Math.max(status, result.status)
    }
  } catch (error) {
    if (args.command === 'lint' && args.values['llms'] === true && collected.diagnostics.length > 0) emitLintSummary(collected, files.length)
    throw error
  }
  finishRun(args, collected, files.length)
  return status
}
