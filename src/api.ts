// The public interface of the 0.2 engine: `parse` gives the tree of contract 3.0, `render` gives HTML.
// Both are compositions of three stages: parse (source to tree), resolve (tree to resolved tree) and render.
import { cloneExpanded, cloneTree, type DocumentNode, forEachSlot, type ListItemNode, type ReadonlyDocumentNode, sameTree } from './ast.ts'
import { buildSource, type ParseFacts, type ParsedTree } from './ast-blocks.ts'
import { withTextTypography } from './ast-text.ts'
import { expandTree, reportNoResolver } from './expand.ts'
import type { LayoutTrace } from './ast-inline.ts'
import type { JoinedText } from './joined-text.ts'
import { validateTree } from './ast-validate.ts'
import { renderDocument, type RenderedDocument } from './html.ts'
import { spellClaimedNode } from './write.ts'
import { buildLayout, createLayoutTrace, type SourceLayout } from './layout.ts'
import { addFinding, type Diagnostic, type Findings, locateFindings } from './diagnostics.ts'
import { expandSnippets, markDefinitions, holdsSnippetNode, holdsSnippetUse, refuseTransformSnippets } from './snippet-expand.ts'
import { readInline } from './written-content.ts'
import { carrySnippetBudget, copyForExpansion, DEEP_VIEWS } from './snippet-marks.ts'
import { CarveError } from './error.ts'
import { type DocumentTransform, type NamedDocumentTransform } from './extensions/types.ts'
export type { DocumentTransform, NamedDocumentTransform } from './extensions/types.ts'
import { type ParseOptions, readOptions, type RenderOptions, type Settings } from './options.ts'
import type { Node } from './ast.ts'
import { ContentLines } from './content-lines.ts'
import { utf8Length } from './positions.ts'
import { chargeDerived, type DerivedBudget, startDerivedBudget } from './derived-text.ts'
import { escapeText } from './html-attributes.ts'
import { admitsType, applyProfile, liveResolution, type XrefCharge } from './profile.ts'
import { checkLength, NO_PROFILE, plainParagraph, profileRule } from './render-input.ts'
export { CarveInputError, checkLength } from './render-input.ts'
import { carryTransformMarks, transformView, withFallbacks } from './resolve-extension.ts'
import { withRenderOutput } from './render-output.ts'
import { separatePlaces } from './separate-places.ts'
import { type Resolution, resolve, xrefDisplayText } from './resolve.ts'
import { firstNotesDirective } from './resolve-views.ts'
import { applyExtensions, declareExtensions, holdsClaimable } from './extensions/claims.ts'
import { validateView } from './view-validate.ts'
import { base64, mapPositions, type SourceText, sourceText } from './byte-source.ts'
import { append } from './append.ts'
import { denseListHtml } from './fast-dense-list.ts'
import { fastCoreHtml } from './fast-core-html.ts'
import { firstAboveSix, HEADING_SHIFT_CODE, headingShiftMessage, shiftHeadings } from './heading-shift.ts'
import { addedDuplicate, capDiagnostics, capIncludeDiagnostics, capLosses, parseDiagnostics, transformedDiagnostics,
  transformedRootOwners, viewIdCounts } from './api-diagnostics.ts'

export { type ParsedTree } from './ast-blocks.ts'
export { capLosses } from './api-diagnostics.ts'

export interface ParseResult {
  tree: DocumentNode
  /** C2-A-172: the diagnostics record, beside the tree. */
  diagnostics: Diagnostic[]
  /** C2-T-024: the include diagnostics past the cap that were counted, not kept. */
  suppressedDiagnostics: number
}

export interface LayoutResult extends ParseResult {
  /** C2-A-003: the source-layout record, beside the tree. */
  layout: SourceLayout
}

/** The output of the resolve stage: the resolved tree and what a render of it needs besides the tree. */
export interface ResolvedTree {
  readonly document: DocumentNode
  /** The options of the render the tree was resolved for. */
  readonly settings: Settings
  readonly resolution: Resolution
  /** C2-H-130: what the profile took out of the tree, in the render-loss channel. */
  readonly losses: Findings
  /** C2-H-172: false where the text nodes are known to hold no bidirectional control. */
  readonly bidi: boolean
  /** C2-H-201: the source of a parsed tree, or its byte length. */
  readonly source?: string | number
  /** The text of each included file of a parsed tree by its id. */
  readonly files?: ReadonlyMap<string, string>
  /** The labels of task items whose blocks a profile degraded before the render, read from the authored items. */
  readonly taskLabels?: ReadonlyMap<ListItemNode, string>
  /** Whether the tree is already in the form the profile writes, so the render does not degrade it. */
  readonly profiled?: boolean
}

export interface RenderResult {
  html: string
  diagnostics: Diagnostic[]
  /** C2-T-024: the include diagnostics past the cap that were counted, not kept. */
  suppressedDiagnostics: number
}

/** C2-H-130: a render under `strictLosses` that lost something returns no output. */
export class CarveRenderError extends CarveError {
  override readonly name = 'CarveRenderError'
  readonly diagnostics: readonly Diagnostic[]

  constructor(diagnostics: readonly Diagnostic[]) {
    super(`the render lost content: ${diagnostics.map((entry) => entry.code).join(', ')}`)
    this.diagnostics = diagnostics
  }
}

/** The facts of the top-level parse with those of every included file and the findings of the expansion. */
function combinedFacts(top: ParseFacts, files: readonly ParseFacts[], found: Findings): ParseFacts {
  const all = [top, ...files]
  const leaves = new Set(top.resolvableLeaves)
  for (const facts of files) for (const leaf of facts.resolvableLeaves) leaves.add(leaf)
  let names: Map<Node, string> | null = null
  if (top.sourceNames !== null) names = new Map(all.flatMap((facts) => [...facts.sourceNames ?? []]))
  return {
    ...top,
    sourceNames: names,
    resolvableLeaves: leaves,
    bidi: all.some((facts) => facts.bidi),
    snippets: all.some((facts) => facts.snippets),
    snippetUses: all.some((facts) => facts.snippetUses),
    addFindings: (findings) => {
      for (const facts of all) facts.addFindings(findings)
      append(findings.entries, found.entries)
      append(findings.nodes, found.nodes)
    },
    footnoteLines: (node) => all.reduce((lines, facts) => lines || facts.footnoteLines(node), 0),
    markupLine: (node) => {
      for (const facts of all) {
        const line = facts.markupLine(node)
        if (line !== undefined) return line
      }
      return undefined
    },
  }
}

/** An extension transform may return snippet nodes the tree builder never saw, so its output is searched for them. */
function withExtensionSnippets(parsed: ParsedTree, transformed: boolean): ParsedTree {
  const facts = parsed.facts
  if (!transformed || facts === null) return parsed
  const snippets = facts.snippets || holdsSnippetNode(parsed.document)
  const snippetUses = facts.snippetUses || (snippets && holdsSnippetUse(parsed.document))
  return { ...parsed, facts: { ...facts, snippets, snippetUses } }
}

function showAuthored(tree: ParsedTree, settings: Settings, trace: LayoutTrace | null): void {
  const show = trace?.beforeClaims
  if (show !== undefined && holdsClaimable(tree.document, settings.extensions, tree.facts?.sourceNames ?? null)) show(tree.document)
}

/**
 * C2-N-003, C2-N-006: the parse of a top-level source, with its includes expanded when the options give a resolver.
 * Without one every include is reported, and a source without includes is returned as it was parsed.
 */
function parseSource(src: string, settings: Settings, positions: boolean, trace: LayoutTrace | null = null,
  byteLength: number | null = null, built: { positions: boolean } = { positions: false }, leading = true): ParsedTree {
  const names = settings.extensions.length > 0
  const parse = (text: string, outer: ParseFacts['scope'] | null, forced = false, frontmatterOpens = true,
    bytes: number | null = null): ParsedTree => {
    const build = (withPositions: boolean): ParsedTree => {
      built.positions ||= withPositions
      return buildSource(text, withPositions, null, outer === null ? trace : null, names, null, outer, frontmatterOpens, bytes)
    }
    let tree = build(positions || forced)
    // C2-X-026: a claimed node is spelled from its authored source, which needs positions.
    if (names && !positions && !forced &&
      holdsClaimable(tree.document, settings.extensions, tree.facts?.sourceNames ?? null)) tree = build(true)
    if (outer === null) showAuthored(tree, settings, trace)
    return withExtensionSnippets(applyExtensions({ ...tree, source: text }, settings.extensions, spellClaimedNode), names)
  }
  const parsed = parse(src, null, false, leading, byteLength)
  const facts = parsed.facts
  const includes = settings.includes
  // C2-N-006: expansion runs where a resolver is given, also over a document that holds no include.
  if (includes !== null) parsed.document.stages = ['includeExpansion']
  if (facts === null || facts.includes.length === 0) return parsed
  if (includes === null) {
    const found: Findings = { entries: [], nodes: [] }
    reportNoResolver(facts.includes, found)
    return { document: parsed.document, facts: combinedFacts(facts, [], found) }
  }
  const expanded = expandTree(parsed, includes, parse, settings.headingIds, positions)
  if (settings.extensions.length > 0) declareExtensions(parsed.document, settings.extensions)
  return { document: parsed.document, facts: combinedFacts(facts, expanded.facts, expanded.findings),
    files: expanded.sources }
}

/** C2-B-218: the parse of a string or of bytes; the positions of bytes count the source bytes. */
function parseInput(source: SourceText, settings: Settings, positions: boolean, trace: LayoutTrace | null = null,
  leading = true): ParsedTree {
  const bytes = source.bytes
  const built = { positions: false }
  const parsed = parseSource(source.text, settings, positions, trace, bytes?.length ?? null, built, leading)
  if (bytes !== null) {
    mapPositions(source, parsed.document)
    parsed.document.srcByteLength = bytes.length
  }
  // A `delete` turns every node into a slow dictionary object, so the strip runs only over a tree built with positions.
  if (!positions && built.positions && settings.extensions.length > 0) {
    const pending: Node[] = [parsed.document]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      delete node.pos
      delete node.segments
      forEachSlot(node, (children) => {
        for (const child of children) pending.push(child)
      })
    }
  }
  return { ...parsed, source: bytes?.length ?? source.text }
}

/** The parse stage of a render: source is parsed, and a supplied tree is validated first. */
function inputStage(input: string | Uint8Array | DocumentNode, settings: Settings, diagnostics = false, validated = false): ParsedTree {
  if (typeof input === 'string' || input instanceof Uint8Array) {
    const source = sourceText(input)
    checkLength(source.text, settings)
    // C2-H-016: only the source lines need positions.
    return parseInput(source, settings, settings.sourceLines || diagnostics)
  }
  if (!validated && !RENDER_COPIES.has(input)) validateView(input, settings.extensions)
  return { document: input, facts: null }
}

/** C2-H-078, C2-X-075: runs `run` with plain text writing smart punctuation as this render writes it. */
export function withRenderText<T>(settings: Settings, run: () => T): T {
  return withTextTypography(settings.smartTypography, settings.quotes, () => withRenderOutput(settings, run))
}

/** The resolve stage: the tree is resolved in place. C2-H-121: the profile waits for the render. */
function resolveStage(parsed: ParsedTree, settings: Settings, lint = false): ResolvedTree {
  const rule = profileRule(settings)
  const losses: Findings = { entries: [], nodes: [] }
  const block = admitsType(rule, 'block_extension', true)
  const admitted = { block, inline: admitsType(rule, 'inline_extension', false), sourceReferences: lint, listTableCaptions: !block }
  const selectedRenderers = Object.fromEntries(Object.entries(settings.renderers).filter(([, renderer]) =>
    settings.mode === 'static' ? renderer.buildTime !== undefined : renderer.render !== undefined))
  const resolution = withRenderText(settings, () =>
    resolve(parsed.document, settings.headingIds, parsed.facts, settings.symbols, selectedRenderers, admitted))
  // A degraded node turns source that the inline scan did not read into text.
  const bidi = parsed.facts === null || rule !== NO_PROFILE || parsed.facts.bidi
  const source = parsed.source
  return { document: parsed.document, settings, resolution, losses, bidi, ...(source === undefined ? {} : { source }),
    ...(parsed.files === undefined ? {} : { files: parsed.files }) }
}

/**
 * The render stage. The profile degrades nodes for this render only, and every list it changed is put
 * back, so the resolved tree is the same afterwards and the stage can run more than once.
 */
function renderStage(resolved: ResolvedTree, reportShift = true, fragments?: string[], sourceOwners?: readonly number[]):
  RenderedDocument {
  const rendered = renderProfiled(resolved, reportShift, fragments, sourceOwners)
  const allowed = resolved.settings.allowLosses
  if (allowed.size === 0) return rendered
  // C2-H-204: an allowed code is left out of the record and counts for neither strictLosses nor maxLosses.
  const losses: Findings = { entries: [], nodes: [] }
  rendered.losses.entries.forEach((entry, index) => {
    if (allowed.has(entry.code)) return
    losses.entries.push(entry)
    losses.nodes.push(rendered.losses.nodes[index]!)
  })
  return { ...rendered, losses }
}

function renderProfiled(resolved: ResolvedTree, reportShift: boolean, fragments?: string[], sourceOwners?: readonly number[]):
  RenderedDocument {
  return withFallbacks(resolved.resolution, () =>
    withRenderText(resolved.settings, () => renderProfiledText(resolved, reportShift, fragments, sourceOwners)))
}

interface ProfileTexts {
  xrefTexts: ReadonlyMap<Node, string>
  derived: DerivedBudget
  charge: (losses: Findings) => XrefCharge
}

/** The texts a profile writes for cross-references, and the budget they draw on. */
export function profileTexts({ document, settings, resolution, source }: ResolvedTree): ProfileTexts {
  const xrefTexts = settings.xrefDisplay ? new Map(resolution.xrefText) : resolution.xrefText
  if (settings.xrefDisplay) {
    for (const node of xrefTexts.keys()) {
      if (node.type === 'xref') xrefTexts.set(node, xrefDisplayText(resolution, node, true))
    }
  }
  // C2-H-201: a degraded cross-reference draws on the budget where its text stands; the render goes on from what it left.
  const derived = startDerivedBudget(document)
  const decided = new Map<Node, boolean>()
  derived.decided = decided
  const { reported } = derived
  const charge = (found: Findings) => (node: Node, text: string, again: boolean): boolean => {
    const known = again ? decided.get(node) : undefined
    if (known === true) return true
    // The merge keeps the first report of the budget that the output holds.
    derived.reported = reported
    // A list read again draws nothing, but its copy can be the one that is written, so it reports the overrun too.
    const cost = known === false ? Infinity : utf8Length(escapeText(text))
    const fits = chargeDerived(derived, found, node, cost, document, source)
    decided.set(node, fits)
    return fits
  }
  return { xrefTexts, derived, charge }
}

function renderProfiledText(resolved: ResolvedTree, reportShift: boolean, fragments?: string[], sourceOwners?: readonly number[]):
  RenderedDocument {
  const { document, settings } = resolved
  const losses: Findings = { entries: [...resolved.losses.entries], nodes: [...resolved.losses.nodes] }
  if (reportShift && settings.headingShift !== 0 && !losses.entries.some(e => e.code === HEADING_SHIFT_CODE)) {
    reportShiftAboveSix(document, settings.headingShift, losses)
  }
  const rule = profileRule(settings)
  if (rule === NO_PROFILE || resolved.profiled) return renderDocument(document, settings, resolved.resolution, losses,
    resolved.bidi, resolved.source, resolved.taskLabels, fragments, sourceOwners, undefined, resolved.files)
  const { xrefTexts, derived, charge } = profileTexts(resolved)
  const { reported } = derived
  const placement = resolved.resolution.notes.length === 0 ? undefined : firstNotesDirective(document.children)
  let placed = true
  const run = applyProfile(document, settings.profile, rule, resolved.resolution, xrefTexts, settings, {
    captureRootOwners: fragments !== undefined, charge,
    // C2-H-158: the title of the note section stands behind the content of the directive that places it.
    // Without a note that is written, the directive is an ordinary one.
    titleLast: (node) => node === placement ? () => placed : undefined,
  })
  try {
    derived.reported = reported
    const resolution = liveResolution(resolved.resolution, run)
    const labels = resolved.taskLabels
    const taskLabels = labels === undefined || labels.size === 0 ? run.taskLabels : new Map([...run.taskLabels, ...labels])
    const from = losses.entries.length
    const rendered = renderDocument(document, settings, resolution, losses, resolved.bidi, resolved.source, taskLabels, fragments,
      run.rootOwners?.map((index) => sourceOwners?.[index] ?? index), derived, resolved.files)
    placed = rendered.written.notes.length > 0
    return { ...rendered, losses: run.losses.merge(rendered.losses, from, rendered.written) }
  } finally {
    run.restore()
  }
}

/** C2-H-208: one entry, at the first heading the shift raised above level 6. */
function reportShiftAboveSix(document: DocumentNode, shift: number, losses: Findings): void {
  const node = firstAboveSix(document)
  if (node === undefined) return
  losses.entries.push({ code: HEADING_SHIFT_CODE, severity: 'warning', channel: 'render-loss', message: headingShiftMessage(shift) })
  losses.nodes.push(node)
}

/** The parse stage: the tree of `src` before resolution (C2-A-106). Positions are on unless `positions` is false. */
export function parseTree(src: string | Uint8Array, options?: ParseOptions): ParsedTree {
  const settings = readOptions(options, 'parse')
  return parseInput(sourceText(src), settings, options?.positions !== false)
}

/**
 * The resolve stage: resolves a parsed tree, or a supplied tree after validating it, for a render
 * with `options`. A parsed tree is resolved in place; a supplied tree is copied first where the profile replaces nodes.
 */
export function resolveTree(input: ParsedTree | DocumentNode, options?: RenderOptions): ResolvedTree {
  const settings = readOptions(options, 'render')
  // C2-N-091: the staged path expands on its own copy too; the parse facts name the authored nodes, so the copy has none.
  const document = 'type' in input ? input : input.document
  const facts = 'type' in input ? null : input.facts
  if (facts === null ? holdsSnippetUse(document) : facts.snippetUses) {
    const authored: ParsedTree = 'type' in input ? inputStage(input, settings) : { ...input, facts: null }
    const expanded = expandStage(document, authored, settings)
    const resolved = shiftedResolve(expanded.parsed, settings, expanded.parsed.document === document, settings.headingShift)
    appendFindings(resolved.losses, expanded.findings)
    return resolved
  }
  if ('type' in input) return shiftedResolve(inputStage(input, settings), settings, true, settings.headingShift)
  // A parsed tree is resolved in place and its facts hold its nodes, so it is not copied: a second call shifts by the difference.
  const applied = PARSED_SHIFT.get(input.document) ?? 0
  const resolved = resolveStage(input, settings)
  if (settings.headingShift !== applied) shiftHeadings(resolved.document, settings.headingShift - applied)
  PARSED_SHIFT.set(input.document, settings.headingShift)
  return resolved
}

/** The heading shift `resolveTree` has applied to each parsed tree it resolved in place. */
const PARSED_SHIFT = new WeakMap<DocumentNode, number>()

/** C2-H-208: resolution, then the heading shift. A supplied tree is the caller's, so it shifts on a copy. */
function shiftedResolve(parsed: ParsedTree, settings: Settings, supplied: boolean, shift: number): ResolvedTree {
  if (shift === 0) return resolveStage(parsed, settings)
  const resolved = resolveStage(supplied ? { ...parsed, document: cloneTree(parsed.document) } : parsed, settings)
  shiftHeadings(resolved.document, shift)
  return resolved
}

/** Render the resolved view with its settings. Under `strictLosses` a render loss throws. */
export function renderTree(resolved: ResolvedTree): string {
  return renderTreeOutput(resolved).html
}

// Source findings belong to the tree before a document transform cloned or
// removed their nodes. Fragments of the resulting view share this record.
const diffSources = new WeakMap<Findings, Diagnostic[]>()

export function renderTreeOutput(resolved: ResolvedTree, fragments?: string[], sourceOwners?: readonly number[]): RenderedDocument {
  const { settings } = resolved
  const source = diffSources.get(resolved.losses)
  const rendered = renderStage(resolved, source === undefined, fragments, sourceOwners)
  if (!settings.strictLosses || (!source?.length && !rendered.losses.entries.length)) return rendered
  const losses = locateFindings(resolved.document, rendered.losses)
  for (const loss of losses) loss.severity = 'error'
  if (!source) throw new CarveRenderError(capDiagnostics(losses, settings).diagnostics)
  const combined = transformedDiagnostics(settings, source, [], [], losses)
  const retained = capDiagnostics(combined, settings).diagnostics
  throw new CarveRenderError(retained)
}

/** The line of the markup behind the attribute lines of a node, which only the parse of its source knows. */
type MarkupLines = Resolution['markupLines']

function extentOf({ type, pos }: Node): string {
  return `${type} ${pos?.startOffset} ${pos?.endOffset} ${pos?.file}`
}

function rootOwners(source: DocumentNode, resolved: DocumentNode): number[] {
  return resolved.children.length === source.children.length ? source.children.map((_, index) => index)
    : transformedRootOwners(source, resolved)
}

/**
 * Resolves a copy of `tree` as `render` resolves its source: with the markup lines that the parse gave the nodes of
 * `tree`, and without positions, which the host callbacks of `render` see only under `sourceLines`.
 */
function resolvedCopy(tree: DocumentNode, options?: RenderOptions, lines?: MarkupLines, owners?: number[]): ResolvedTree {
  const resolved = resolveTree(cloneTree(tree), options)
  // The owners are found by position, so before the positions go.
  if (owners !== undefined) append(owners, rootOwners(tree, resolved.document))
  if (lines === undefined) return resolved
  if (!resolved.settings.sourceLines) dropPositions(resolved.document)
  if (!resolved.settings.sourceLines || lines.size === 0) return resolved
  // A snippet use makes the resolve stage expand on one more copy, so the nodes are known by their place in the source.
  const places = new Map([...lines].map(([node, line]) => [extentOf(node), line]))
  const pending: Node[] = [resolved.document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const line = places.get(extentOf(node))
    if (line !== undefined) resolved.resolution.markupLines.set(node, line)
    forEachSlot(node, (children) => { append(pending, children) }, undefined, resolved.document.extensions)
  }
  return resolved
}

/** What a strict render counts from the parse: the source, which places a loss, and the diagnostics. */
export interface ParseRecord { text?: string, diagnostics: Diagnostic[] }

/** What a render lost before its final view: in the source, in failed transforms and in the heading shift. */
interface EarlyLosses { source: Diagnostic[], failures: Diagnostic[], shift: Diagnostic[] }

/**
 * C2-T-057: the HTML of a resolved tree and of each of its top-level blocks, written by one render. With `parsed`, the
 * source and the diagnostics of its parse, a strict render throws the record that `render` of the source throws.
 */
export function renderWithFragments(tree: DocumentNode, options?: RenderOptions, lines?: MarkupLines, parsed?: ParseRecord):
  { html: string, fragments: string[] } {
  const early: EarlyLosses | undefined = parsed !== undefined && options?.strictLosses === true
    ? { source: [...parsed.diagnostics], failures: [], shift: [] } : undefined
  const own = early === undefined ? options : { ...options, strictLosses: false }
  const fragments = Array<string>(tree.children.length).fill('')
  const transformed = options?.extensions?.some((entry) => entry.documentTransform !== undefined) === true
  const owners: number[] | undefined = transformed ? [] : undefined
  const view = transformed ? resolveDiffView(tree, own, owners, lines, early) : resolvedCopy(tree, own, lines)
  const resolved = parsed?.text === undefined ? view : { ...view, source: parsed.text }
  const { html, losses } = renderTreeOutput(resolved, fragments, owners)
  if (early !== undefined) refuseLosses(early, locateFindings(resolved.document, losses), resolved.settings)
  return { html, fragments }
}

function refuseLosses({ source, failures, shift }: EarlyLosses, view: Diagnostic[], settings: Settings): void {
  const all = transformedDiagnostics({ ...settings, strictLosses: true }, source, failures, shift, view)
  const lost = all.filter((entry) => entry.channel === 'render-loss' && !settings.allowLosses.has(entry.code))
  // The positions of the parse are for the snapshot; `render` has them only under `sourceLines`.
  if (!settings.sourceLines) for (const entry of lost) delete entry.range
  if (lost.length > 0) throw new CarveRenderError(lost.slice(0, settings.maxLosses))
}

/** Render top-level blocks with the complete document's resolution and neighboring blocks in scope. */
export function renderBlockFragments(tree: DocumentNode, options?: RenderOptions): string[] {
  return renderWithFragments(tree, options).fragments
}

/** The resolved tree of `src` with its diagnostics. Positions are on unless `positions` is false (C2-A-138). */
export function parseWithDiagnostics(src: string | Uint8Array, options?: ParseOptions): ParseResult {
  const settings = readOptions(options, 'parse')
  const parsed = parseInput(sourceText(src), settings, options?.positions !== false)
  const resolved = resolveStage(parsed, settings)
  return { tree: resolved.document, ...capIncludeDiagnostics(parseDiagnostics(resolved, parsed),
    settings.includes?.maxDiagnostics ?? 100) }
}

/** The resolved tree of `src` (spec/0.2/ast.md). The diagnostics are not asked for, so none is given a position. */
export function parse(src: string | Uint8Array, options?: ParseOptions): DocumentNode {
  return parseResolved(src, options).document
}

function parseResolved(src: string | Uint8Array, options?: ParseOptions): ResolvedTree {
  const settings = readOptions(options, 'parse')
  return resolveStage(parseInput(sourceText(src), settings, options?.positions !== false), settings)
}

/** `parse` with the markup lines of its nodes, and with its diagnostics where a strict render counts them. */
export function parseForRender(src: string | Uint8Array, options: ParseOptions, strict: boolean):
  { tree: DocumentNode, lines: MarkupLines, record: ParseRecord } {
  const own = readOptions(options, 'parse')
  const parsed = parseInput(sourceText(src), own, options.positions !== false)
  const resolved = resolveStage(parsed, own)
  const record = !strict ? { diagnostics: [] }
    : { text: sourceText(src).text, diagnostics: own.extensions.length > 0 ? parseDiagnostics(resolved, parsed) : [] }
  return { tree: resolved.document, lines: resolved.resolution.markupLines, record }
}

/**
 * The resolved tree of `src` with its diagnostics and its source-layout record (spec/0.2/source-layout.md).
 * The tree is the one `parse` gives for the same options (C2-T-005, C2-L-003): the record states its ranges in
 * positions, so they are built and then dropped from the tree under `positions: false`.
 */
export function parseWithLayout(src: string | Uint8Array, options?: ParseOptions): LayoutResult {
  const { tree, diagnostics, suppressedDiagnostics, layout } = parseWithLayoutCore(src, options)
  if (options?.positions === false) dropPositions(tree)
  return { tree, diagnostics, suppressedDiagnostics, layout }
}

export function dropPositions(document: DocumentNode): void {
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    delete node.pos
    delete node.segments
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) }, undefined, document.extensions)
  }
}

interface LintParse extends LayoutResult {
  resolved: ResolvedTree
  includes: boolean
  /** The source pieces of the text that continuation rows joined. */
  joined: JoinedText
  contentLines: ContentLines
}

/** Reads the tree and its layout before a claim changes the tree, which it must not keep. */
export type AuthoredReader = (document: DocumentNode, layout: SourceLayout) => void

/** The lint caller owns this tree and never exposes or mutates its inert table children. */
export function parseWithLayoutForLint(src: string | Uint8Array, options?: ParseOptions, suppressNoResolver = false,
  compactTables = true, leading = true, readAuthored?: AuthoredReader):
  LintParse {
  return parseWithLayoutCore(src, options, { compactTables, suppressNoResolver, leading, readAuthored })
}

/** The HTML of a tree that `parseWithLayoutForLint` resolved, for the lint facts that read the rendered ids (C2-W-150). */
export function renderForLint(resolved: ResolvedTree): string {
  return renderStage(resolved, false).html
}
/** C2-N-091: the tree of the render, which expands the snippet uses, for the lint facts that read its headings. */
export function expandForLint({ document, settings, source }: ResolvedTree): ResolvedTree {
  const copy = copyForExpansion(document)
  const findings: Findings = { entries: [], nodes: [] }
  expandSnippets(copy, findings, expansionSettings(settings, source, false), document)
  return resolveStage({ document: copy, facts: null, ...(source === undefined ? {} : { source }) }, settings, true)
}

function parseWithLayoutCore(src: string | Uint8Array, options: ParseOptions | undefined,
  lint?: { compactTables: boolean, suppressNoResolver: boolean, leading: boolean, readAuthored: AuthoredReader | undefined }):
  LintParse {
  const settings = readOptions(options, 'parse')
  const trace = createLayoutTrace()
  if (lint?.compactTables) trace.compactTables = true
  const source = sourceText(src)
  const read = lint?.readAuthored
  if (read !== undefined) trace.beforeClaims = (document) => { read(document, buildLayout(source.text, document, trace)) }
  const parsed = parseInput(source, settings, true, trace, lint?.leading)
  const resolved = resolveStage(parsed, settings, lint !== undefined)
  const found = parseDiagnostics(resolved, parsed)
  const diagnostics = lint?.suppressNoResolver ? found.filter((entry) => entry.code !== 'include-no-resolver') : found
  return { tree: resolved.document,
    ...capIncludeDiagnostics(diagnostics, settings.includes?.maxDiagnostics ?? 100),
    layout: sourceLayout(source, resolved.document, trace), resolved, joined: trace.joined,
    contentLines: new ContentLines(source.text, trace),
    includes: (parsed.facts?.includes.length ?? 0) > 0 }
}
/** C2-L-056: the layout of bytes that are not well-formed UTF-8 keeps them in base64, and its ranges count them. */
function sourceLayout(source: SourceText, document: DocumentNode, trace: LayoutTrace): SourceLayout {
  // The ranges are those of the positions, which count the source bytes already.
  const layout = buildLayout(source.text, document, trace)
  const bytes = source.bytes
  return bytes === null ? layout : { ...layout, encoding: 'base64', source: base64(bytes) }
}
/**
 * The HTML of Carve source or of a tree (spec/0.2/html.md), with the diagnostics of the run, each
 * with its position (C2-A-173). Under `strictLosses` a render that lost something returns no output.
 */
export function renderWithDiagnostics(input: string | Uint8Array | ReadonlyDocumentNode, options?: RenderOptions): RenderResult {
  return renderWithSettings(input, readOptions(options, 'render'))
}
/** Internal entry for callers that already validated their render settings. */
export function renderWithSettings(input: string | Uint8Array | ReadonlyDocumentNode, settings: Settings): RenderResult {
  const registered = registeredTransforms(settings)
  if (registered.length > 0) return transformedRender(input, registered, settings)
  const authored = writableRenderInput(input, settings)
  const plain = plainParagraph(authored, settings)
  if (plain !== undefined) return { html: plain, diagnostics: [], suppressedDiagnostics: 0 }
  return plainRender(authored, settings)
}

/** Use one source parse for an assessment and its matching HTML render. */
export function renderSourceWithAssessment<T>(source: string, options: RenderOptions | undefined,
  assess: (tree: DocumentNode) => T): { rendered: RenderResult, assessment: T } {
  const settings = readOptions(options, 'render')
  const prepared = expandStage(source, inputStage(source, settings, true), settings)
  const transforms = registeredTransforms(settings)
  const rendered = transforms.length > 0 ? transformedRender(source, transforms, settings, true, prepared)
    : plainRender(source, settings, false, settings.headingShift, true, false, prepared)
  return { rendered, assessment: assess(prepared.parsed.document) }
}

/**
 * C2-N-091: the snippet expansion of a render, on the render's own tree: a supplied tree is copied first. A view a
 * transform returned (`transformed`) is not expanded: its snippet nodes are refused (C2-N-095).
 */
function hasExpandableUse(parsed: ParsedTree): boolean {
  return parsed.facts === null ? holdsSnippetUse(parsed.document) : parsed.facts.snippetUses
}

/** HTML-only roundtrip carriers are absent from the returned render view. */
function expansionSettings(settings: Settings, source: string | number | undefined, origins: boolean):
  Parameters<typeof expandSnippets>[2] {
  return { roundtrip: origins ? false : settings.roundtrip, source, origins, read: readInline }
}

function expandStage(input: string | Uint8Array | DocumentNode, parsed: ParsedTree, settings: Settings,
  transformed = false, origins = false): { parsed: ParsedTree, findings: Findings } {
  const findings: Findings = { entries: [], nodes: [] }
  if (typeof input === 'string' && !input.includes('{{') && (parsed.facts?.includes.length ?? 0) === 0) return { parsed, findings }
  if (transformed) {
    if (holdsSnippetNode(parsed.document)) refuseTransformSnippets(parsed.document, findings)
    return { parsed, findings }
  }
  if (!hasExpandableUse(parsed)) return { parsed, findings }
  const own = isCallerTree(input) ? { ...parsed, document: copyForExpansion(parsed.document) } : parsed
  const touched = expandSnippets(own.document, findings, expansionSettings(settings, parsed.source, origins),
    parsed.document)
  const leaves = own.facts?.resolvableLeaves as Set<Node> | undefined
  if (leaves !== undefined) for (const node of touched) leaves.add(node)
  return { parsed: own, findings }
}

/** C2-T-054: the resolved view before document transforms and HTML, with provenance on admitted snippet copies. */
export function renderView(input: string | Uint8Array | ReadonlyDocumentNode, options?: RenderOptions): DocumentNode {
  const settings = readOptions(options, 'render')
  // Source input is parsed with positions even when HTML does not need them.
  const own = isCallerTree(input) ? renderCopy(input, settings.extensions) : internalInput(input)
  const expanded = expandStage(own, inputStage(own, settings, true), settings, false, true)
  return shiftedResolve(expanded.parsed, settings, false, settings.headingShift).document
}

/** `shift`: the heading shift still to apply, 0 for a view that a transform has already shifted. */
function plainRender(input: string | Uint8Array | DocumentNode, settings: Settings, validated = false,
  shift = settings.headingShift, reportShift = true, transformed = false,
  prepared?: ReturnType<typeof expandStage>): RenderResult {
  const expanded = prepared ?? expandStage(input, inputStage(input, settings, true, validated), settings, transformed)
  const parsed = expanded.parsed
  const resolved = shiftedResolve(parsed, settings, isCallerTree(input) && parsed.document === input, shift)
  appendFindings(resolved.losses, expanded.findings)
  const rendered = renderStage(resolved, reportShift)
  const diagnostics = [...parseDiagnostics(resolved, parsed), ...locateFindings(resolved.document, rendered.losses)]
  if (settings.strictLosses) for (const entry of diagnostics) {
    if (entry.channel === 'render-loss') entry.severity = 'error'
  }
  return { html: refusesStrict(diagnostics, settings) ? '' : rendered.html, ...capDiagnostics(diagnostics, settings) }
}

/** C2-H-130, C2-H-205: whether `strictLosses` refuses the render, which the entries decide before `maxLosses` caps them. */
function refusesStrict(diagnostics: readonly Diagnostic[], settings: Settings): boolean {
  return settings.strictLosses && diagnostics.some((entry) => entry.channel === 'render-loss' && !settings.allowLosses.has(entry.code))
}

function appendFindings(to: Findings, from: Findings): void {
  for (let at = 0; at < from.entries.length; at++) addFinding(to, from.nodes[at] ?? null, from.entries[at]!)
}

/** Whether a transform gave back its input as it was; a tree too deep to compare counts as changed. */
function unchanged(next: DocumentNode, view: DocumentNode): boolean {
  try {
    return sameTree(next, view)
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
}

function applies(entry: DocumentTransform, view: DocumentNode): boolean {
  return entry.appliesTo === undefined || entry.appliesTo(view)
}

/** One transform of a copy of `view`; the copy carries the snippet side tables, and a new root the budget. */
function runTransform(entry: DocumentTransform, view: DocumentNode, rootOwners?: readonly number[]):
  { next: DocumentNode, nextOwners?: number[] } {
  const input = DEEP_VIEWS.has(view) ? cloneExpanded(view) : cloneTree(view)
  const rootRefs = rootOwners === undefined ? undefined : new WeakMap<Node, number>()
  if (rootRefs !== undefined) for (const [index, node] of input.children.entries()) {
    rememberRootNodes(node, rootOwners?.[index] ?? index, rootRefs, view.extensions)
  }
  carryTransformMarks(view, input)
  const next = entry.transform(input)
  if (next !== input) carrySnippetBudget(input, next)
  return { next, ...(rootRefs === undefined ? {} : { nextOwners: transformedOwners(view, next, rootOwners!, rootRefs) }) }
}

/** A rebuilt root may still hold copied child objects from its source root. */
function rememberRootNodes(root: Node, owner: number, refs: WeakMap<Node, number>, extensions?: DocumentNode['extensions']): void {
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    refs.set(node, owner)
    forEachSlot(node, (children) => { pending.push(...children) }, undefined, extensions)
  }
}

function carriedOwner(root: Node, refs: WeakMap<Node, number>, extensions?: DocumentNode['extensions']): number {
  const direct = refs.get(root)
  if (direct !== undefined) return direct
  let owner = -1
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const found = refs.get(node)
    if (found !== undefined) {
      if (owner >= 0 && owner !== found) return -1
      owner = found
    }
    forEachSlot(node, (children) => { pending.push(...children) }, undefined, extensions)
  }
  return owner
}

function adoptRootOwners(owners?: number[], next?: readonly number[]): void {
  if (owners !== undefined && next !== undefined) { owners.length = 0; append(owners, next) }
}

function applyDocumentTransforms(view: DocumentNode, transforms: readonly NamedDocumentTransform[], extensions: Settings['extensions'],
  rootOwners?: number[]): {
  view: DocumentNode, failures: Diagnostic[], validated: boolean, changed: boolean
} {
  const failures: Diagnostic[] = []
  // A duplicate the source already holds is reported by the parse; only one a transform adds fails it.
  let counts: Map<string, number> | undefined
  let validated = false
  let changed = false
  for (const entry of transforms) {
    try {
      if (!applies(entry, view)) continue
      const { next, nextOwners } = runTransform(entry, view, rootOwners)
      // A view the transform left as it was is checked once; its ids are those of its input.
      if (unchanged(next, view)) {
        if (!validated) validateView(next, extensions)
        validated = true
        view = next
        continue
      }
      validateView(next, extensions)
      const after = viewIdCounts(next)
      const added = addedDuplicate(counts ?? viewIdCounts(view), after)
      if (added !== undefined) throw new Error(`duplicate authored id ${added}`)
      counts = after
      view = next
      adoptRootOwners(rootOwners, nextOwners)
      validated = true
      changed = true
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      failures.push({ code: 'extension-transform-failed', severity: 'warning', channel: 'render-loss',
        message: `The document transform ${entry.name} failed: ${detail}`, path: '' })
    }
  }
  return { view, failures, validated, changed }
}

/** Copy-preserved roots keep their owner even when a host edits their contents or moves them. */
function transformedOwners(before: DocumentNode, after: DocumentNode, owners: readonly number[], refs: WeakMap<Node, number>): number[] {
  const mapped = after.children.map((node) => carriedOwner(node, refs, after.extensions))
  if (mapped.every((owner) => owner >= 0)) return mapped
  const fallback = transformedRootOwners(before, after)
  return mapped.map((owner, index) => owner >= 0 ? owner : owners[fallback[index]!] ?? -1)
}

/** C2-X-053: the document transforms of the registered extensions, in registration order. */
function registeredTransforms(settings: Settings): NamedDocumentTransform[] {
  const transforms: NamedDocumentTransform[] = []
  for (const entry of settings.extensions) {
    if (entry.documentTransform !== undefined) transforms.push({ ...entry.documentTransform, name: entry.name })
  }
  return transforms
}

function rememberDiffSource(source: ResolvedTree, view: ResolvedTree, early: boolean): ResolvedTree {
  const { settings } = source
  // With an early record the view's render must not report the shift again.
  if (early) diffSources.set(view.losses, [])
  if (!settings.strictLosses) return view
  if (settings.headingShift !== 0) reportShiftAboveSix(source.document, settings.headingShift, source.losses)
  diffSources.set(view.losses, source === view ? [] : expansionDiagnostics(source, source.losses))
  return view
}

/** The losses of the view that the transforms receive, before a host can change or remove its nodes. */
function recordSource({ document, losses, settings }: ResolvedTree, early: EarlyLosses): void {
  append(early.source, locateFindings(document, losses))
  const shift: Findings = { entries: [], nodes: [] }
  if (settings.headingShift !== 0) reportShiftAboveSix(document, settings.headingShift, shift)
  append(early.shift, locateFindings(document, shift))
}

/** The resolved render view that a two-tree renderer compares, including registered document transforms. */
export function resolveDiffView(document: DocumentNode, options?: RenderOptions, sourceOwners?: number[], lines?: MarkupLines,
  early?: EarlyLosses): ResolvedTree {
  const settings = readOptions(options, 'render')
  const transforms = registeredTransforms(settings)
  if (transforms.length === 0) return resolveTree(document, options)
  const owners: number[] | undefined = sourceOwners === undefined ? undefined : []
  const resolved = resolvedCopy(document, options, lines, owners)
  if (early !== undefined) recordSource(resolved, early)
  markTransformBaseline(document, resolved.document)
  const transformed = withFallbacks(resolved.resolution, () =>
    withRenderText(settings, () => applyDocumentTransforms(transformView(resolved), transforms, settings.extensions, owners)))
  if (settings.strictLosses && transformed.failures.some((entry) => !settings.allowLosses.has(entry.code))) {
    const losses = transformed.failures.map((entry): Diagnostic => ({ ...entry, severity: 'error' }))
    throw new CarveRenderError(capLosses(losses, settings).diagnostics)
  }
  if (early !== undefined) append(early.failures, transformed.failures)
  if (sourceOwners !== undefined && owners !== undefined) append(sourceOwners, owners)
  if (!transformed.changed) return rememberDiffSource(resolved, resolved, early !== undefined)
  const view = separatePlaces(transformed.view)
  const expanded = expandStage(view, inputStage(view, settings, true, transformed.validated),
    settings, true)
  const final = shiftedResolve(expanded.parsed, settings, expanded.parsed.document === view, 0)
  appendFindings(final.losses, expanded.findings)
  if (sourceOwners !== undefined && final.document.children.length !== view.children.length) {
    const expandedOwners = transformedRootOwners(view, final.document)
    adoptRootOwners(sourceOwners, expandedOwners.map((index) => owners?.[index] ?? -1))
  }
  return rememberDiffSource(resolved, final, early !== undefined)
}

/** C2-X-053 to C2-X-055: transforms run in registration order on a copy, leaving the authored tree intact. */
export function renderWithDocumentTransforms(
  input: string | Uint8Array | ReadonlyDocumentNode, transforms: readonly NamedDocumentTransform[], options?: RenderOptions,
): RenderResult {
  const settings = readOptions(options, 'render')
  const all = [...registeredTransforms(settings), ...transforms]
  // With no transform the shift runs in place, as in renderWithDiagnostics.
  if (all.length === 0 && settings.headingShift !== 0) return plainRender(writableRenderInput(input, settings), settings)
  return transformedRender(input, all, settings)
}

/** Reuse the resolved view when no transform changed it and its output has no positional loss. */
function unchangedViewRender(resolved: ResolvedTree, sourceDiagnostics: Diagnostic[], failures: Diagnostic[],
  settings: Settings): RenderResult | undefined {
  const rendered = renderStage(resolved)
  // A loss needs the second resolution's positions, which may differ from the source tree's positions.
  if (rendered.losses.entries.length > 0) return undefined
  const diagnostics = [...sourceDiagnostics, ...failures]
  if (settings.strictLosses) for (const entry of diagnostics) {
    if (entry.channel === 'render-loss') entry.severity = 'error'
  }
  const capped = capDiagnostics(diagnostics, settings)
  return { html: refusesStrict(diagnostics, settings) ? '' : rendered.html, ...capped }
}

function expansionDiagnostics(resolved: ResolvedTree, findings: Findings): Diagnostic[] {
  if (findings.entries.length === 0) return []
  const allowed = resolved.settings.allowLosses
  return locateFindings(resolved.document, findings).filter((entry) => !allowed.has(entry.code))
}

/** C2-N-095: the definitions of the resolved view the transforms receive, those with no use among them. */
function markTransformBaseline(input: string | Uint8Array | DocumentNode, view: DocumentNode, snippets?: boolean): void {
  // An include may bring definitions the source does not spell.
  if (typeof input !== 'string' || input.includes('{$') || input.includes('{{')) markDefinitions(view, snippets)
}

function transformedRender(
  input: string | Uint8Array | ReadonlyDocumentNode, transforms: readonly NamedDocumentTransform[], settings: Settings, positions = true,
  prepared?: ReturnType<typeof expandStage>,
): RenderResult {
  const authored = internalInput(isCallerTree(input) ? cloneTree(input) : input)
  const expanded = prepared ?? expandStage(authored, inputStage(authored, settings, positions), settings)
  const parsed = expanded.parsed
  const resolved = resolveStage(parsed, settings)
  appendFindings(resolved.losses, expanded.findings)
  // C2-N-093: the findings of the expansion stand for the view the transforms receive, whichever path renders it.
  const sourceDiagnostics = [...parseDiagnostics(resolved, parsed), ...expansionDiagnostics(resolved, expanded.findings)]
  // C2-H-208: capture the shift's own above-six result before any host can change the level.
  const shiftLosses: Findings = { entries: [], nodes: [] }
  if (settings.headingShift !== 0) {
    shiftHeadings(resolved.document, settings.headingShift)
    reportShiftAboveSix(resolved.document, settings.headingShift, shiftLosses)
  }
  const shiftDiagnostics = settings.allowLosses.has(HEADING_SHIFT_CODE) ? [] : locateFindings(resolved.document, shiftLosses)
  markTransformBaseline(authored, resolved.document, parsed.facts?.snippets)
  const { view, failures, validated, changed } = withFallbacks(resolved.resolution, () =>
    withRenderText(settings, () => applyDocumentTransforms(transformView(resolved), transforms, settings.extensions)))
  if (!changed) {
    const direct = unchangedViewRender(resolved, sourceDiagnostics, failures, settings)
    if (direct !== undefined) return direct
  }
  const final = validated ? separatePlaces(view) : resolved.document
  // A node that the transforms left as written keeps its position, so its losses are still found in the source.
  const stage = expandStage(final, { ...inputStage(final, settings, true, validated),
    ...(parsed.source === undefined ? {} : { source: parsed.source }),
    ...(parsed.files === undefined ? {} : { files: parsed.files }) }, settings, true)
  const rendered = plainRender(final, settings, validated, 0, false, true, stage)
  const diagnostics = transformedDiagnostics(settings, sourceDiagnostics, failures, shiftDiagnostics, rendered.diagnostics)
  const capped = capDiagnostics(diagnostics, settings)
  return { html: refusesStrict(diagnostics, settings) ? '' : rendered.html,
    diagnostics: capped.diagnostics, suppressedDiagnostics: capped.suppressedDiagnostics + rendered.suppressedDiagnostics }
}

function writableRenderInput(input: string | Uint8Array | ReadonlyDocumentNode, settings: Settings):
  string | Uint8Array | DocumentNode {
  // The staged API resolves an unfrozen tree in place; the public calls pass a `renderCopy`.
  if (!isCallerTree(input) || !Object.isFrozen(input)) return internalInput(input)
  return renderCopy(input, settings.extensions)
}

/** Internal render stages only inspect a supplied tree until their own copy is made. */
function internalInput(input: string | Uint8Array | ReadonlyDocumentNode): string | Uint8Array | DocumentNode {
  return input as string | Uint8Array | DocumentNode
}

/** The validated copies of a caller's tree that a render may resolve in place without checking them again. */
const RENDER_COPIES = new WeakSet<object>()

/** A validated copy of a caller's tree for a render call, which never writes to the caller's tree (C2-T-055). */
export function renderCopy(input: ReadonlyDocumentNode, extensions: Settings['extensions']): DocumentNode {
  validateTree(input, undefined, undefined, extensions)
  const copy = cloneTree(input)
  RENDER_COPIES.add(copy)
  return copy
}

function isCallerTree<T extends ReadonlyDocumentNode>(input: string | Uint8Array | T): input is T {
  return typeof input !== 'string' && !(input instanceof Uint8Array) && !RENDER_COPIES.has(input)
}

/** `plainRender` on the tree that `render` makes, whose callbacks see no positions. */
function positionlessRender(input: string | Uint8Array | DocumentNode, settings: Settings): RenderResult {
  return plainRender(input, settings, false, settings.headingShift, true, false,
    expandStage(input, inputStage(input, settings), settings))
}

/**
 * The HTML of a strict render with extensions. A failed claim transform is an entry of the parse, so the record decides,
 * made without a cap: a cap of 0 would hide that a loss occurred.
 */
function strictHtml(input: string | Uint8Array | ReadonlyDocumentNode, transforms: readonly NamedDocumentTransform[],
  settings: Settings): string {
  const uncapped = { ...settings, maxLosses: Infinity }
  const { html, diagnostics } = transforms.length > 0 ? transformedRender(input, transforms, uncapped, false)
    : positionlessRender(writableRenderInput(input, uncapped), uncapped)
  const lost = diagnostics.filter((entry) => entry.channel === 'render-loss')
  if (lost.length > 0) throw new CarveRenderError(lost.slice(0, settings.maxLosses))
  return html
}

export function render(input: string | Uint8Array | ReadonlyDocumentNode, options?: RenderOptions): string {
  const settings = readOptions(options, 'render')
  // Stateless tight lists can be written directly without constructing a tree.
  if (typeof input === 'string' && options === undefined) {
    const html = denseListHtml(input)
    if (html !== undefined) return html
    const core = fastCoreHtml(input, settings)
    if (core !== undefined) return core
  }
  const registered = registeredTransforms(settings)
  if (settings.strictLosses && settings.extensions.length > 0) return strictHtml(input, registered, settings)
  if (registered.length > 0) return transformedRender(input, registered, settings, false).html
  const authored = writableRenderInput(input, settings)
  const expanded = expandStage(authored, inputStage(authored, settings), settings)
  const resolved = shiftedResolve(expanded.parsed, settings, isCallerTree(authored) && expanded.parsed.document === authored,
    settings.headingShift)
  appendFindings(resolved.losses, expanded.findings)
  return renderTree(resolved)
}
