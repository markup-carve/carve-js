// What the Markdown, plain-text and ANSI exports share: the resolved copy of the tree, the loss record and the text
// of the nodes whose output does not depend on the target.
import { cloneShared } from '../clone.ts'
import { CarveError } from '../error.ts'
import {
  type BlockExtensionNode, captionOf, type DocumentNode, type FootnoteNode, type FootnoteRefNode, type FrontmatterNode, type HeadingNode,
  type ImageNode, type IncludeNode, type Inline, isInlineParent, type LinkNode, type Node,
  type NodeHandlers, type SmartPunctuationNode,
} from '../ast.ts'
import { type TreeSummary, validateTree } from '../ast-validate.ts'
import { pointerKey } from '../ast.ts'
import { type ExtensionDefinition } from '../extensions/types.ts'
import { derivedTextBudget } from '../derived-text.ts'
import { capLosses } from '../api.ts'
import { type Diagnostic, type Findings, locateFindings, setStandIn, standIn } from '../diagnostics.ts'
import type { DiagnosticCode } from '../diagnostic-codes.ts'
import { type ExportTarget } from '../target-names.ts'
import { attributeBlockText, isUrlAllowed } from '../html-attributes.ts'
import {
  CarveOptionError, checkType, extensionQuotes, extensionsValue, type HeadingIds, readOptions, type Profile, type Social, socialValue,
  type UrlPolicy, unreadOption,
} from '../options.ts'
import { admitsType, applyProfile, inlinesText, liveResolution, type ProfileRun } from '../profile.ts'
import type { Written } from '../profile-losses.ts'
import type { ExtensionView } from '../rendered-extensions.ts'
import { isListTableDiv, listTableAsTable, listTableCaption, listTableDivAsTable, listTableSource } from './list-table.ts'
import type { NoteLabels } from './note-labels.ts'
import { COUNT_DEFAULTS } from '../option-tables.ts'
import { PROFILES } from '../render-tables.ts'
import { utf8Length } from '../positions.ts'
import { type IdMode, resolve, RESOLVED_HEADING_IDS, type Resolution } from '../resolve.ts'
import { slugify } from '../slug.ts'
import { plainText, quotedGlyph, type QuoteGlyphs, withTextTypography } from '../ast-text.ts'
import { includeMessage } from '../expand.ts'
import { includeSource } from '../include.ts'
import { expandSnippets, SNIPPET_BUDGETS } from '../snippet-expand.ts'
import { readInline } from '../written-content.ts'

/** The options every export reads. */
export interface ExportOptions {
  /** Writes the glyph of smart punctuation (the default), or the characters as typed when false. */
  smartTypography?: boolean
  /** Throws `CarveExportError` instead of returning a result that lost something. */
  strictLosses?: boolean
  /** C2-H-205: the losses the result keeps, the first ones in order; the rest are counted. Default 100. */
  maxLosses?: number
  /** The schemes a link or an image may use; a denied destination is written empty and reported. */
  urlPolicy?: UrlPolicy
  /** Degrades constructs outside this render profile before export. */
  profile?: Profile
  /** Registered extensions; the quote glyphs of `carve.smartQuotes` apply while smart typography is on (C2-X-075). */
  extensions?: readonly ExtensionDefinition[]
}

export interface MarkdownSocialOptions {
  /** C2-H-126 for the Markdown export: a mention or a tag with a URL is written as a link. */
  social?: Social | null
}

/** What an export returns: its text and the losses of the run. */
export interface ExportResult {
  output: string
  diagnostics: Diagnostic[]
  /** C2-H-205: the losses past `maxLosses`, counted and not kept. */
  suppressedDiagnostics: number
}

/**
 * Thrown under `strictLosses` when the export lost something. `diagnostics` holds the losses `maxLosses` keeps and
 * `suppressedDiagnostics` counts the others, so the total is their sum.
 */
export class CarveExportError extends CarveError {
  override readonly name = 'CarveExportError'
  readonly diagnostics: readonly Diagnostic[]
  readonly suppressedDiagnostics: number

  constructor(diagnostics: readonly Diagnostic[], suppressedDiagnostics = 0) {
    const total = diagnostics.length + suppressedDiagnostics
    const codes = diagnostics.map((entry) => entry.code).join(', ')
    super(`the export lost ${total} construct${total === 1 ? '' : 's'}${codes === '' ? '' : `: ${codes}`}`)
    this.diagnostics = diagnostics
    this.suppressedDiagnostics = suppressedDiagnostics
  }
}

export { type ExportTarget } from '../target-names.ts'

/** The loss codes only the exports report, beside the render-loss codes of the catalog they share with HTML. */
export const EXPORT_LOSS_CODES: readonly DiagnosticCode[] = [
  'markdown-container-flattened', 'markdown-caption-flattened', 'markdown-attributes-dropped', 'fence-title-dropped', 'raw-html-escaped',
  'table-header-row-demoted', 'table-header-cell-demoted', 'list-style-dropped', 'table-span-flattened', 'ruby-flattened',
  'editorial-comment-flattened', 'markdown-abbreviation-dropped', 'markdown-metadata-dropped',
]

/** The bound of a recursive walk, above the parser's own nesting limit, for supplied trees. */
export const MAX_EXPORT_DEPTH = 1000

export interface Exporter {
  target: ExportTarget
  profile: Profile
  document: DocumentNode
  /** The first child of the document where it is frontmatter (C2-T-086), read before a profile can empty a block above another one. */
  leadingFrontmatter: FrontmatterNode | undefined
  resolution: Resolution
  smartTypography: boolean
  /** The quote glyphs smart typography writes, or null for those of C2-H-078. */
  quotes: QuoteGlyphs | null
  urlPolicy: UrlPolicy
  /** The social option of the Markdown export, null for the other targets. */
  social: Social | null
  /** Whether the profile admits links (C2-H-167). */
  linksAllowed: boolean
  losses: Findings
  derivedBudget: number
  /** Bytes of derived text (abbreviation expansions, cross-reference labels) still allowed in this run. */
  derivedLeft: number
  derivedReported: boolean
  depth: number
  linkDepth: number
  /** C2-H-205: adds the losses of the profile and puts the tree back. */
  finishProfile: (() => void) | undefined
  /** The footnote definitions whose every reference the profile removed; they are not written. */
  hiddenNotes: ReadonlySet<Node>
  /** C2-N-098: the labels of the notes, where the document holds an included file. */
  notes: NoteLabels | undefined
}

function checkPolicy(value: unknown): void {
  if (typeof value !== 'object' || value === null) throw new CarveOptionError('urlPolicy', 'not an object')
  for (const [name, list] of Object.entries(value)) {
    if (name !== 'deny' && name !== 'allow') throw new CarveOptionError('urlPolicy', `unknown field ${name}`,
      'invalid-value', `/${pointerKey(name)}`)
    if (!Array.isArray(list) || !list.every((item) => typeof item === 'string')) {
      throw new CarveOptionError('urlPolicy', `${name} is not a list of schemes`, 'invalid-value', `/${pointerKey(name)}`)
    }
  }
}

/** The output of the handler of `node`'s type, or undefined where the table has none. */
export function dispatch<R, C>(table: NodeHandlers<R, C>, node: Node, context: C): R | undefined {
  const handler = table[node.type] as ((node: Node, context: C) => R) | undefined
  return handler?.(node, context)
}

/** Every node of the tree below `root`, its slots and the fields that hold nodes included. */
export function eachNode(root: Node, visit: (node: Node) => void): void {
  const pending: Node[] = [root]
  const push = (value: unknown): void => {
    if (typeof value === 'object' && value !== null && 'type' in value) pending.push(value as Node)
  }
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    visit(node)
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(push)
      else push(value)
    }
  }
}

/** Whether an expanded include stands in a named slot, such as the rows of a list table, of one of the extensions. */
export function slotsHoldInclude(extensions: readonly BlockExtensionNode[]): boolean {
  let found = false
  for (const { slots } of extensions) {
    if (slots === undefined) continue
    for (const child of Object.values(slots).flat()) {
      eachNode(child, (inner) => {
        if (inner.type === 'include') found ||= inner.children !== undefined
        else if (inner.type === 'block_extension') found ||= slotsHoldInclude([inner])
      })
    }
  }
  return found
}

/**
 * Refuses an options value that is not an object, an unknown name, or a value of the wrong kind. `own` names further
 * boolean options; `headingShift` is an option of the Markdown export only (C2-H-209).
 */
export function checkExportOptions(options: unknown, own: readonly string[] = [], target?: ExportTarget): void {
  if (options === undefined) return
  if (typeof options !== 'object' || options === null || Array.isArray(options)) throw new CarveOptionError('options', 'not an object')
  for (const [name, value] of Object.entries(options)) {
    if (value === undefined) continue
    checkExportOption(name, value, own, target)
  }
}

function checkExportOption(name: string, value: unknown, own: readonly string[], target: ExportTarget | undefined): void {
  if (name === 'smartTypography' || name === 'strictLosses' || own.includes(name)) {
    if (typeof value !== 'boolean') throw new CarveOptionError(name, 'not a boolean')
    return
  }
  if (name === 'urlPolicy') return checkPolicy(value)
  if (name === 'extensions') {
    extensionsValue(value)
    return
  }
  if (name === 'maxLosses') return checkType(name, value)
  if (name === 'profile') {
    if (typeof value !== 'string' || !PROFILES.has(value)) throw new CarveOptionError(name, 'unknown profile')
    return
  }
  if (name === 'headingShift' && target === 'markdown') return checkType(name, value)
  if (name === 'social' && target === 'markdown') return void socialValue({ social: value })
  throw unreadOption(name)
}

/** The leading frontmatter, as an object of its own: a supplied tree may hold the same object in a second place. */
function leadingFrontmatter({ children }: DocumentNode): FrontmatterNode | undefined {
  const [first] = children
  if (first?.type !== 'frontmatter') return undefined
  const own = { ...first }
  children[0] = own
  return own
}

/** Validates `document`, then expands and resolves a copy, so the caller's tree is not changed. */
export function startExport(
  target: ExportTarget, document: DocumentNode, options: (ExportOptions & MarkdownSocialOptions) | undefined,
): Exporter {
  const summary: TreeSummary = { snippetUses: false }
  validateTree(document, undefined, undefined, [], undefined, summary)
  const copy = cloneShared(document)
  const losses: Findings = { entries: [], nodes: [] }
  if (summary.snippetUses) expandSnippets(copy, losses, { roundtrip: false, source: undefined, read: readInline }, document)
  const snippetBudget = SNIPPET_BUDGETS.get(copy)
  const smartTypography = options?.smartTypography !== false
  const quotes = smartTypography ? extensionQuotes(extensionsValue(options?.extensions)) : null
  // The Markdown list-table writer also consumes the row slots of a fallback-resolved table.
  const { ids, missingIds } = exportHeadingIds(document, summary)
  const admitted = { block: true, inline: true, sourceReferences: true, listTableCaptions: true, missingIds }
  const resolution = withTextTypography(smartTypography, quotes, () =>
    resolve(copy, ids, null, {}, {}, admitted))
  const derivedBudget = snippetBudget?.budget ?? derivedTextBudget(document, undefined)
  return {
    leadingFrontmatter: leadingFrontmatter(copy),
    target, profile: options?.profile ?? 'full', document: copy, resolution,
    smartTypography, quotes, urlPolicy: options?.urlPolicy ?? {},
    ...linkSettings(options),
    losses, derivedBudget, derivedLeft: snippetBudget?.left ?? derivedBudget,
    derivedReported: snippetBudget?.reported ?? false, depth: 0, linkDepth: 0,
    finishProfile: undefined, hiddenNotes: new Set(), notes: undefined,
  }
}

/**
 * C2-H-022, C2-H-131: a resolved tree keeps the heading ids of its parse, so a reference resolves where its HTML resolves
 * it. Those ids predate snippet expansion, so a tree with snippet uses regenerates them under the value it was resolved
 * with while its ids still carry it; otherwise an id that fits several values takes the first. The parse gave no id to the
 * headings of a note that only the caption of a claimed list table refers to (C2-X-032), so `missingIds` generates those.
 */
function exportHeadingIds(document: DocumentNode, summary: TreeSummary): { ids: IdMode, missingIds?: HeadingIds } {
  if (document.stages?.includes('referenceResolution') !== true) return { ids: 'keep-case' }
  const headings = (summary.headings ?? []).filter((heading) => heading.attrs?.id === undefined)
  if (summary.snippetUses) return { ids: parseHeadingIds(document, headings) }
  const lacksId = headings.some((heading) => heading.generatedId === undefined) && captionRefersToNote(document)
  return lacksId ? { ids: 'parse', missingIds: parseHeadingIds(document, headings) } : { ids: 'parse' }
}

/** The value the parse of `document` resolved it with, as far as its headings without an authored id tell. */
function parseHeadingIds(document: DocumentNode, headings: readonly HeadingNode[]): HeadingIds {
  if (headings.length === 0) return 'keep-case'
  const resolved = RESOLVED_HEADING_IDS.get(document)
  if (headings.every((heading) => heading.generatedId === undefined)) {
    if (!captionRefersToNote(document)) return 'off'
    return resolved ?? (hasHeadingOutsideNotes(document, headings) ? 'off' : 'keep-case')
  }
  const carries = (mode: HeadingIds): boolean => headings.every((heading) =>
    heading.generatedId === undefined || carriesSlug(heading.generatedId, slugify(plainText(heading.children), mode)))
  // A tree edited after its resolve may no longer carry the value it was resolved with.
  if (resolved !== undefined && resolved !== 'off' && carries(resolved)) return resolved
  return SLUG_MODES.find(carries) ?? 'keep-case'
}

function hasHeadingOutsideNotes(document: DocumentNode, headings: readonly HeadingNode[]): boolean {
  const inNotes = new Set<Node>()
  eachNode(document, (node) => {
    if (node.type === 'footnote') eachNode(node, (below) => { inNotes.add(below) })
  })
  return headings.some((heading) => !inNotes.has(heading))
}

/** Whether the caption of a list-table extension holds a footnote reference. */
function captionRefersToNote(document: DocumentNode): boolean {
  if (document.extensions?.some(({ name }) => name === 'carve.listTable') !== true) return false
  let refers = false
  eachNode(document, (node) => {
    if (node.type !== 'block_extension') return
    for (const inline of listTableCaption(node)) eachNode(inline, (below) => { refers ||= below.type === 'footnote_ref' })
  })
  return refers
}

const SLUG_MODES: readonly HeadingIds[] = ['keep-case', 'lower', 'ascii', 'ascii-lower', 'ascii-strict', 'ascii-strict-lower']

/** Whether `id` is `slug`, or `slug` with the suffix of C2-H-024. */
function carriesSlug(id: string, slug: string): boolean {
  return id === slug || (id.startsWith(`${slug}-`) && /^[1-9][0-9]*$/u.test(id.slice(slug.length + 1)))
}

/** `checkExportOptions` admits `social` on the Markdown export only; links follow the profile (C2-H-167). */
function linkSettings(options: (ExportOptions & MarkdownSocialOptions) | undefined): { social: Social | null, linksAllowed: boolean } {
  const profile = options?.profile
  const rule = profile === undefined ? undefined : PROFILES.get(profile)
  const linksAllowed = rule === undefined ||
    ((rule.allowedInline?.includes('link') ?? true) && !(rule.deniedInline?.includes('link') ?? false))
  return { social: options?.social ?? null, linksAllowed }
}

/**
 * C2-X-036: an export writes the fallback of an extension, its `children` where that is empty. Of a list table, Markdown writes
 * the rows and the caption, and the others the caption and the fallback.
 */
function extensionLists({ target }: Exporter, before: ProfileRun['before']): Written['locate'] {
  const tables = new Map<Node, boolean>()
  const writes = ({ extension, step }: ExtensionView): boolean => {
    let table = tables.get(extension)
    if (table === undefined) {
      table = target === 'markdown' && extension.type === 'block_extension' && listTableAsTable(extension) !== undefined
      tables.set(extension, table)
    }
    if (table) return step !== 'fallback'
    if (step === 'slots/caption') {
      return target !== 'markdown' && extension.type === 'block_extension' && listTableCaption(extension).length > 0
    }
    const { fallback } = extension
    if (extension.type === 'inline_extension') return step === (fallback === undefined ? 'children' : 'fallback')
    // Where the profile left nothing of a fallback, the export writes the children too.
    return step === 'fallback' ? fallback !== undefined && before(fallback).length > 0 : fallback?.length === 0 && step === 'children'
  }
  return (view, _, at) => {
    for (let around = view; around !== null; around = around.above) if (!writes(around)) return null
    return [at]
  }
}

/** `copy`, which stands for `node` of the tree: a loss on it is one on `node`. */
export function standingFor<T extends Node>(node: Node, copy: T): T {
  setStandIn(copy, standIn(node))
  return copy
}

/** The content of the caption that Markdown flattens behind its host, that of the made-up table of a list table included. */
function flattenedCaption(entry: Diagnostic, node: Node): readonly Node[] | undefined {
  if (entry.code !== 'markdown-caption-flattened') return undefined
  return captionOf(node)?.children.flatMap((child): Node[] => isInlineParent(child) ? [child, ...child.children] : [child])
}

/** Applies a profile after target-specific tree changes, such as the Markdown heading shift. */
export function applyExportProfile(x: Exporter, options: ExportOptions | undefined): void {
  const profile = options?.profile
  if (profile === undefined || profile === 'full') return
  const settings = readOptions({ profile, urlPolicy: options?.urlPolicy, smartTypography: options?.smartTypography }, 'render')
  const run = applyProfile(x.document, profile, PROFILES.get(profile)!, x.resolution, x.resolution.xrefText, settings,
    {
    output: x.target === 'markdown' ? 'markdown' : 'text',
    // The profile can take out the block that kept the div from being a table.
    titleLast: (node) => x.target === 'markdown' && node.type === 'div' && isListTableDiv(node)
      ? () => listTableDivAsTable(node) !== undefined : undefined,
  })
  const before = x.resolution.notes
  x.resolution = liveResolution(x.resolution, run)
  const from = x.losses.entries.length
  x.finishProfile = () => {
    const written = {
      notes: footnoteDefinitions(x),
      locate: extensionLists(x, run.before),
      captionOf: flattenedCaption,
      sourceOf: listTableSource,
    }
    x.losses = run.losses.merge(x.losses, from, written)
    run.restore()
  }
  const written = new Set(x.resolution.notes.map((note) => note.definition))
  x.hiddenNotes = new Set(before.flatMap((note) => (note.definition === null || written.has(note.definition) ? [] : [note.definition])))
}

/** The result of a run: the losses take their positions from the copy, which keeps the positions of the input. */
export function finishExport(x: Exporter, output: string, options: ExportOptions | undefined): ExportResult {
  x.finishProfile?.()
  const found = locateFindings(x.document, x.losses)
  // C2-H-205: the cap keeps the first losses and changes no output; strictLosses counts the suppressed ones too.
  const maxLosses = options?.maxLosses ?? MAX_LOSSES_DEFAULT
  const { diagnostics, suppressedDiagnostics } = capLosses(found, { allowLosses: NO_ALLOWED_LOSSES, maxLosses })
  if (options?.strictLosses === true && found.length > 0) throw new CarveExportError(diagnostics, suppressedDiagnostics)
  return { output, diagnostics, suppressedDiagnostics }
}

const NO_ALLOWED_LOSSES: ReadonlySet<DiagnosticCode> = new Set()
const MAX_LOSSES_DEFAULT = COUNT_DEFAULTS.get('maxLosses')!

export function loss(x: Exporter, node: Node | null, code: DiagnosticCode, message: string,
  severity: 'warning' | 'error' = 'warning'): void {
  x.losses.entries.push({ code, severity, channel: 'render-loss', message })
  x.losses.nodes.push(node)
}

/** Descends one level of the tree, refusing a supplied tree nested past `MAX_EXPORT_DEPTH`. */
export function descend(x: Exporter): void {
  if (x.depth >= MAX_EXPORT_DEPTH) throw new CarveOptionError('document', `nested deeper than ${MAX_EXPORT_DEPTH} levels`)
  x.depth++
}

/** Runs `run` one level down the tree. */
export function nested<T>(x: Exporter, run: () => T): T {
  descend(x)
  try {
    return run()
  } finally {
    x.depth--
  }
}

/** A copy of `nodes` with the content of each strong that `unwraps` accepts in its place. A node that `keeps` accepts stays as it is. */
export function withoutStrong(nodes: readonly Inline[], unwraps: (node: Inline) => boolean = () => true,
  keeps: (node: Inline) => boolean = () => false): Inline[] {
  const result: Inline[] = []
  const pending = [{ nodes, at: 0, out: result }]
  for (let list = pending.at(-1); list !== undefined; list = pending.at(-1)) {
    const node = list.nodes[list.at++]
    if (node === undefined) pending.pop()
    else if (node.type === 'strong' && unwraps(node)) pending.push({ nodes: node.children, at: 0, out: list.out })
    else if (!keeps(node) && 'children' in node && Array.isArray(node.children)) {
      const children: Inline[] = []
      list.out.push(standingFor(node, { ...node, children } as Inline))
      pending.push({ nodes: node.children as Inline[], at: 0, out: children })
    } else list.out.push(node)
  }
  return result
}

export function insideLink<T>(x: Exporter, run: () => T): T {
  x.linkDepth++
  try {
    return run()
  } finally {
    x.linkDepth--
  }
}

/**
 * Takes `text` from the budget of derived text (C2-H-201). Past the budget the caller writes the plain form, and
 * the first such occurrence is reported.
 */
export function drawDerived(x: Exporter, node: Node, text: string): boolean {
  const cost = utf8Length(text)
  if (cost <= x.derivedLeft) {
    x.derivedLeft -= cost
    return true
  }
  if (!x.derivedReported) {
    x.derivedReported = true
    loss(x, node, 'derived-text-budget', 'Wrote an abbreviation or a cross-reference in its plain form: ' +
      `the derived text of this render reached its budget of ${x.derivedBudget} bytes`)
  }
  return false
}

/** One key for a term and its expansion. */
export function expansionKey(term: string, expansion: string): string {
  return `${term.length}:${term}${expansion}`
}

/** The destination of a link or an image, empty where the URL policy denies its scheme (reported on `node`). */
export function allowedDestination(x: Exporter, url: string, node: Node): string {
  if (isUrlAllowed(url, x.urlPolicy)) return url
  const message = node.type === 'image' ? 'Blanked a denied image source' : 'Blanked a denied destination scheme'
  loss(x, node, 'destination-denied', message, 'error')
  return ''
}

/** A denied link under the comment profile keeps only its label text. */
export function commentDeniedLink(x: Exporter, node: LinkNode): boolean {
  if (x.profile !== 'comment' || (node.key !== undefined && node.href === undefined)) return false
  return !isUrlAllowed(node.href ?? '', x.urlPolicy)
}

/** C2-H-163: a denied autolink under the comment profile keeps only its visible text. */
export function commentDeniedAutolink(x: Exporter, node: Node & { href: string }): boolean {
  return x.profile === 'comment' && !isUrlAllowed(node.href, x.urlPolicy)
}

/** The same degraded child text the HTML comment profile writes for a denied link. */
export function commentLinkText(x: Exporter, node: LinkNode): string {
  return inlinesText(node.children, true, x.resolution.xrefText, x.smartTypography)
}

/** Whether a definition that stayed in the resolved tree may be written under this profile. */
export function profileAdmitsBlock(x: Exporter, type: string): boolean {
  return admitsType(PROFILES.get(x.profile)!, type, true)
}

export function rawDropped(x: Exporter, node: Node & { format: string }, block: boolean): void {
  loss(x, node, 'raw-format-dropped', `Dropped ${block ? 'block' : 'inline'} raw format "${node.format}" while rendering ${x.target}`)
}

export function smartText(x: Exporter, node: SmartPunctuationNode): string {
  return x.smartTypography ? quotedGlyph(node, x.quotes) : node.source
}

/** C2-H-086, C2-H-139: the label part of an unresolved reference as typed, then its attribute block as text. */
export function referenceLabel(node: LinkNode | ImageNode, key: string): string {
  const label = node.refForm === 'collapsed' ? '[]' : node.refForm === 'shortcut' ? '' : `[${key}]`
  return label + attributeBlockText(node)
}

/** Whether a link or an image is a reference that found no definition. */
export function isUnresolved(node: LinkNode | ImageNode): boolean {
  return node.key !== undefined && (node.type === 'link' ? node.href === undefined : node.src === undefined)
}

/** The text a cross-reference stands for, or its source where it found no target. */
export function xrefText(x: Exporter, node: Node & { type: 'xref', key: string, href?: string }): { text: string, resolved: boolean } {
  const text = node.href === undefined ? undefined : x.resolution.xrefText.get(node)
  if (text === undefined) return { text: `</#${node.key}>`, resolved: false }
  return { text: drawDerived(x, node, text) ? text : node.key, resolved: true }
}

/** C2-H-133: an include that was not expanded is written as its source line, and reported. */
export function unexpandedInclude(x: Exporter, node: IncludeNode): string {
  loss(x, node, 'include-unresolved', includeMessage('include-unresolved', { path: node.path }))
  return includeSource(node)
}

/** The label a reference is written with, undefined where it finds no note; `footnotes` holds the keys of a document without includes. */
export function noteLabel(x: Exporter, node: FootnoteRefNode, footnotes: ReadonlySet<string>): string | undefined {
  if (x.notes !== undefined) return x.notes.labelOf(node)
  return x.resolution.noteOf.has(node) || footnotes.has(node.key) ? node.key : undefined
}

function isBlank(value: string): boolean {
  return /^[ \t]*$/u.test(value)
}

/** Whether the line that starts beside `from` and runs in the direction `step` holds only comments and spaces. */
function isCommentOnlyLine(nodes: readonly Inline[], from: number, step: number, atEnd: boolean, nested: boolean): boolean {
  let comment = false
  for (let at = from; at >= 0 && at < nodes.length; at += step) {
    const node = nodes[at]!
    if (node.type === 'comment') comment = true
    else if (node.type === 'soft_break' || node.type === 'hard_break') return comment && !atEnd
    else if (node.type !== 'text' || !isBlank(node.value)) return false
  }
  return comment && !nested
}

/**
 * C2-H-069: a comment-only line takes one line break with it, the one behind it, or the one before it where the
 * content ends with the comment. `nested` is true for the children of an inline node.
 */
export function isSkippedBreak(nodes: readonly Inline[], at: number, nested: boolean): boolean {
  return isCommentOnlyLine(nodes, at - 1, -1, false, nested) || isCommentOnlyLine(nodes, at + 1, 1, true, nested)
}

/**
 * The footnote definitions in source order, the first of each key. A profile that admits footnotes drops only a note
 * whose references it removed; an unreferenced definition stays, as without a profile.
 */
export function footnoteDefinitions(x: Exporter): readonly FootnoteNode[] {
  const found: FootnoteNode[] = []
  if (!profileAdmitsBlock(x, 'footnote')) return found
  if (x.notes !== undefined) return x.notes.definitions
  const keys = new Set<string>()
  for (const child of x.document.children) {
    if (child.type !== 'footnote' || keys.has(child.key) || x.hiddenNotes.has(child)) continue
    keys.add(child.key)
    found.push(child)
  }
  return found
}

/** Bidirectional controls the exports never write (U+202A to U+202E, U+2066 to U+2069). */
export function stripBidi(text: string): string {
  return text.replace(/[‪-‮⁦-⁩]/gu, '')
}

/** The text of each inline type that is not the text of its children. */
const PLAIN_TEXT: NodeHandlers<string, Exporter> = {
  text: (node) => node.value,
  code: (node) => node.value,
  literal_inline: (node) => node.value,
  math: (node) => node.value,
  smart_punctuation: (node, x) => smartText(x, node),
  soft_break: () => ' ',
  hard_break: () => ' ',
  non_breaking_space: () => ' ',
  autolink: (node) => node.text ?? node.href,
  image: (node) => node.alt ?? '',
  abbreviation: (node) => node.key,
  symbol: (node) => `:${node.name}:`,
  mention: (node) => node.label ?? `@${node.target}`,
  tag: (node) => `#${node.name}`,
  xref: (node, x) => x.resolution.xrefText.get(node) ?? `</#${node.key}>`,
  caption_number: (node) => (node.n === undefined ? '#' : String(node.n)),
  citation_group: (node) => node.raw,
  critic_comment: (node) => node.value,
  comment: () => '',
  raw_inline: () => '',
  ruby: (node, x) => node.pairs.map((pair) => plainInlineText(x, pair.base)).join(''),
}

/** The text of inline content with no styling, for a measure or a slug. */
export function plainInlineText(x: Exporter, nodes: readonly Inline[], own: NodeHandlers<string, Exporter> = {}): string {
  let out = ''
  for (const node of nodes) {
    const text = dispatch(own, node, x) ?? dispatch(PLAIN_TEXT, node, x)
    if (text !== undefined) out += text
    else if ('children' in node && Array.isArray(node.children)) out += plainInlineText(x, node.children as readonly Inline[], own)
  }
  return out
}
