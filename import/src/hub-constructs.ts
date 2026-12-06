// The preserved-construct record of a hub import: what the library read in the caller's input, and whether the
// imported tree holds it. Ranges are UTF-8 bytes of the input, as the importer's own findings count them (C2-M-081).
import type { Event, Token } from 'micromark-util-types'
import type { DocumentNode } from '../../src/index.ts'
import { forEachSlot, type Node } from '../../src/ast.ts'
import { isDiagnosticCode } from '../../src/diagnostic-codes.ts'
import { ADMONITION_KINDS } from './html-constructs.ts'
import { byteOffsetTable, type ImportDiagnostic } from './kit.ts'

/** One construct of the input; `status` is `preserved` when the tree is shown to hold it, `unverified` otherwise. */
export interface ImportConstruct {
  /** The construct as the source library names it: a micromark token type or a djot.js node tag. */
  construct: string
  /** The Carve node type the construct imports as. */
  node: string
  status: 'preserved' | 'unverified'
  range: { startOffset: number, endOffset: number }
}

interface Found { construct: string, node: string, start: number, end: number }

/** micromark token types (CommonMark, GFM, math, frontmatter) and the node each one imports as. */
const MARKDOWN_NODES: Readonly<Record<string, string>> = {
  atxHeading: 'heading', setextHeading: 'heading', blockQuote: 'block_quote', listOrdered: 'list', listUnordered: 'list',
  codeFenced: 'code_block', codeIndented: 'code_block', thematicBreak: 'thematic_break', htmlFlow: 'raw_block',
  table: 'table', mathFlow: 'math', gfmFootnoteDefinition: 'footnote', yaml: 'frontmatter', toml: 'frontmatter',
  directiveContainer: 'div',
  strong: 'strong', emphasis: 'emphasis', strikethrough: 'delete', codeText: 'code', link: 'link', image: 'image',
  autolink: 'link', literalAutolink: 'link', hardBreakEscape: 'hard_break', hardBreakTrailing: 'hard_break',
  htmlText: 'raw_inline', mathText: 'math', gfmFootnoteCall: 'footnote_ref',
}

export const GFM_ASSESSMENT_TYPES: ReadonlySet<string> = new Set([
  ...Object.keys(MARKDOWN_NODES), 'paragraph', 'definition', 'definitionDestinationString',
])

const NORMALIZED_GFM = new Set(['autolink', 'literalAutolink'])

const MARKDOWN_CODES = Object.fromEntries(Object.keys(MARKDOWN_NODES)
  .map(type => [type, `markdown-${type.replace(/[A-Z]/gu, letter => `-${letter.toLowerCase()}`)}`])) as Record<string, string>

/** One source-line assessment, built while the hub is already walking micromark's events. */
export function gfmAssessment(token: Token, sourceLine: number): ImportDiagnostic | undefined {
  if (token.type === 'paragraph') return { code: 'markdown-paragraph', channel: 'import-assessment',
    severity: 'info', message: 'paragraph assessed during GFM import', foreignType: 'paragraph',
    sourceLine, fidelity: 'preserved', confidence: 'exact' }
  if (token.type === 'definition') return { code: 'markdown-definition', channel: 'import-assessment',
    severity: 'info', message: 'definition assessed during GFM import', foreignType: 'definition',
    sourceLine, fidelity: 'normalized', confidence: 'exact' }
  const node = MARKDOWN_NODES[token.type]
  if (node === undefined) return undefined
  const normalized = NORMALIZED_GFM.has(token.type)
  const code = MARKDOWN_CODES[token.type] ?? `markdown-${token.type}`
  if (!isDiagnosticCode(code)) throw new Error(`unknown Markdown assessment code ${code}`)
  return { code, channel: 'import-assessment',
    severity: 'info', message: `${token.type} assessed during GFM import`, foreignType: token.type,
    sourceLine, fidelity: normalized ? 'normalized' : 'preserved', confidence: 'exact' }
}

/** A loss can lower the confidence of the construct it came from. */
const WRITER_LOSSES = new Set(['writer-refused', 'structure-unspellable', 'field-unspellable'])

function nodeTypeAtPath(document: DocumentNode, path: string): string | undefined {
  let value: unknown = document
  let type: string | undefined
  for (const segment of path.split('/').slice(1)) {
    if (value === null || typeof value !== 'object') break
    const kind: unknown = Reflect.get(value, 'type')
    if (typeof kind === 'string') type = kind
    value = Reflect.get(value, segment.replaceAll('~1', '/').replaceAll('~0', '~'))
  }
  if (value !== null && typeof value === 'object') {
    const kind: unknown = Reflect.get(value, 'type')
    if (typeof kind === 'string') type = kind
  }
  return type === 'document' ? undefined : type
}

function writerLossNodes(document: DocumentNode, diagnostics: readonly ImportDiagnostic[]):
  { nodes: Set<string>, unknown: boolean } {
  const nodes = new Set<string>()
  let unknown = false
  for (const entry of diagnostics) {
    if (!WRITER_LOSSES.has(entry.code)) continue
    const node = entry.path === undefined ? undefined : nodeTypeAtPath(document, entry.path)
    if (node === undefined) unknown = true
    else nodes.add(node)
  }
  return { nodes, unknown }
}

function assessmentNode(entry: ImportDiagnostic): string | undefined {
  return entry.foreignType === 'paragraph' ? 'paragraph' : MARKDOWN_NODES[entry.foreignType ?? '']
}

function assessmentGroup(node: string): string {
  return node === 'block_quote' || node === 'div' ? 'admonition-host' : node
}

// These inline constructs keep their tree node unless an HTML or writer loss names it. Other constructs can flatten
// children without a loss (notably image alt text), so their imports need a node-count check.
const DIRECT_ASSESSMENTS = new Set(['paragraph', 'strong', 'emphasis', 'strikethrough', 'codeText', 'link',
  'autolink', 'literalAutolink', 'hardBreakEscape', 'hardBreakTrailing', 'definition'])

function unverifiedAssessmentNodes(assessments: readonly ImportDiagnostic[], document: DocumentNode,
  records?: readonly ImportConstruct[]): Set<string> {
  if (records !== undefined) return new Set()
  if (assessments.every(entry => DIRECT_ASSESSMENTS.has(entry.foreignType ?? ''))) return new Set()
  const expected = new Map<string, number>()
  for (const entry of assessments) {
    const node = assessmentNode(entry)
    if (node !== undefined && node !== 'paragraph') {
      const group = assessmentGroup(node)
      expected.set(group, (expected.get(group) ?? 0) + 1)
    }
  }
  const counts = countNodes(document)
  const failures = new Set([...expected].filter(([group, count]) =>
    (group === 'admonition-host'
      ? (counts.get('block_quote') ?? 0) + (counts.get('div') ?? 0) + (counts.get('admonition') ?? 0)
      : counts.get(group)) !== count).map(([group]) => group))
  return new Set([...assessments].map(assessmentNode).filter((node): node is string =>
    node !== undefined && failures.has(assessmentGroup(node))))
}

function degradeParagraph(parent: ImportDiagnostic): void {
  parent.fidelity = 'degraded'
  parent.severity = 'warning'
  parent.confidence = 'inferred'
  parent.message = 'paragraph contains a construct that could not be verified during GFM import'
}

function nodeVerified(node: string | undefined, record: ImportConstruct | undefined,
  unverified: ReadonlySet<string>, directVerified: boolean): boolean {
  return directVerified || (record?.status !== 'unverified' && !unverified.has(node ?? ''))
}

function assessOne(entry: ImportDiagnostic, flagged: ReadonlySet<string>, writer: { nodes: ReadonlySet<string>, unknown: boolean },
  unverified: ReadonlySet<string>, record: ImportConstruct | undefined, directVerified: boolean,
  directDenied: boolean): void {
  const node = record?.node ?? assessmentNode(entry)
  const elementFlagged = !directVerified && (NODE_ELEMENTS[node ?? ''] ?? []).some(element => flagged.has(element))
  const verified = nodeVerified(node, record, unverified, directVerified)
  const writerClean = !writer.unknown && !writer.nodes.has(node ?? '')
  if (!directDenied && verified && writerClean && !elementFlagged) return
  entry.severity = 'warning'
  entry.fidelity = 'degraded'
  entry.confidence = 'inferred'
  entry.message = `${entry.foreignType} could not be verified during GFM import`
}

function destinationKey(node: string, url: string): string { return `${node}\0${url}` }

function directDestinationCounts(document: DocumentNode): Map<string, number> {
  const counts = new Map<string, number>()
  const pending: Node[] = [document]
  while (pending.length > 0) {
    const node = pending.pop()!
    const url = node.type === 'link' || node.type === 'autolink' ? node.href : node.type === 'image' ? node.src
      : node.type === 'footnote_ref' ? node.key : undefined
    if (url !== undefined) {
      const key = destinationKey(node.type === 'autolink' ? 'link' : node.type, url)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    forEachSlot(node, children => { for (const child of children) pending.push(child) })
  }
  return counts
}

function verifiedDestinations(document: DocumentNode, urls: ReadonlyMap<ImportDiagnostic, string | null>): Set<ImportDiagnostic> {
  const expected = new Map<string, number>()
  for (const [entry, url] of urls) {
    const node = assessmentNode(entry)
    if (url === null || node === undefined) continue
    const key = destinationKey(node, url)
    expected.set(key, (expected.get(key) ?? 0) + 1)
  }
  const actual = directDestinationCounts(document)
  return new Set([...urls].filter(([entry, url]) => {
    const node = assessmentNode(entry)
    return url !== null && node !== undefined && (actual.get(destinationKey(node, url)) ?? 0) >=
      (expected.get(destinationKey(node, url)) ?? 0)
  }).map(([entry]) => entry))
}

interface GfmFinishContext {
  flagged: ReadonlySet<string>
  writer: { nodes: ReadonlySet<string>, unknown: boolean }
  unverified: ReadonlySet<string>
  verified: ReadonlySet<ImportDiagnostic>
  otherFindings: ReadonlySet<string>
  paragraphParents: ReadonlyMap<ImportDiagnostic, ImportDiagnostic> | undefined
  destinationUrls: ReadonlyMap<ImportDiagnostic, string | null>
}

function finishGfmEntry(entry: ImportDiagnostic, record: ImportConstruct | undefined, context: GfmFinishContext): void {
  const node = assessmentNode(entry)
  const element = node === 'link' || node === 'footnote_ref' ? 'a' : node === 'image' ? 'img' : undefined
  const directVerified = context.verified.has(entry) && element !== undefined && !context.otherFindings.has(element)
  if (directVerified && record !== undefined) record.status = 'preserved'
  assessOne(entry, context.flagged, context.writer, context.unverified, record, directVerified,
    context.destinationUrls.get(entry) === null)
  if (record?.range !== undefined) entry.range = record.range
  const parent = context.paragraphParents?.get(entry)
  if (parent !== undefined && (entry.fidelity === 'degraded' || entry.fidelity === 'dropped')) degradeParagraph(parent)
}

export function finishGfmAssessments(assessments: ImportDiagnostic[], diagnostics: readonly ImportDiagnostic[],
  document: DocumentNode, records?: readonly ImportConstruct[],
  paragraphParents?: ReadonlyMap<ImportDiagnostic, ImportDiagnostic>,
  destinationUrls: ReadonlyMap<ImportDiagnostic, string | null> = new Map()): ImportDiagnostic[] {
  if (assessments.length === 0) return assessments
  if (diagnostics.length === 0 && records === undefined &&
    assessments.every(entry => DIRECT_ASSESSMENTS.has(entry.foreignType ?? ''))) return assessments
  const context: GfmFinishContext = {
    flagged: new Set(diagnostics.flatMap(entry => entry.foreignType === undefined ? [] : [entry.foreignType])),
    writer: writerLossNodes(document, diagnostics),
    unverified: unverifiedAssessmentNodes(assessments, document, records),
    verified: destinationUrls.size === 0 ? new Set() : verifiedDestinations(document, destinationUrls),
    paragraphParents,
    destinationUrls,
    otherFindings: new Set(diagnostics.filter(entry => entry.code !== 'import-destination-denied')
    .flatMap(entry => entry.foreignType === undefined ? [] : [entry.foreignType]))
  }
  let recordIndex = 0
  for (const entry of assessments) {
    if (entry.foreignType === 'definition') continue
    const record = entry.foreignType === 'paragraph' ? undefined : records?.[recordIndex++]
    finishGfmEntry(entry, record, context)
  }
  return assessments
}

/** djot.js node tags and the node each one imports as. */
const DJOT_NODES: Readonly<Record<string, string>> = {
  heading: 'heading', block_quote: 'block_quote', bullet_list: 'list', ordered_list: 'list', task_list: 'list',
  definition_list: 'definition_list', code_block: 'code_block', thematic_break: 'thematic_break', raw_block: 'raw_block',
  table: 'table', div: 'div', footnote: 'footnote',
  strong: 'strong', emph: 'emphasis', delete: 'delete', insert: 'insert', mark: 'highlight', superscript: 'superscript',
  subscript: 'subscript', verbatim: 'code', link: 'link', image: 'image', url: 'link', email: 'link', span: 'span',
  hard_break: 'hard_break', inline_math: 'math', display_math: 'math', raw_inline: 'raw_inline',
  footnote_reference: 'footnote_ref',
}

/** The HTML elements a node type is read from; a finding on one of them leaves the node type unverified. */
const NODE_ELEMENTS: Readonly<Record<string, readonly string[]>> = {
  admonition: ['blockquote', 'aside'], heading: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'], block_quote: ['blockquote'],
  list: ['ul', 'ol', 'li', 'input'],
  definition_list: ['dl', 'dt', 'dd'], code_block: ['pre'], thematic_break: ['hr'],
  table: ['table', 'thead', 'tbody', 'tr', 'th', 'td'], div: ['div'], footnote: ['section'], strong: ['strong'],
  emphasis: ['em'], delete: ['del'], insert: ['ins'], highlight: ['mark'], superscript: ['sup'], subscript: ['sub'],
  code: ['code'], link: ['a'], image: ['img'], span: ['span'], hard_break: ['br'], footnote_ref: ['a', 'sup'],
}

/** The hub writes a container directive of an admonition kind as an admonition, any other as a div. */
function nameDirective(directive: Found | undefined, name: string): undefined {
  if (directive !== undefined && (ADMONITION_KINDS as readonly string[]).includes(name)) directive.node = 'admonition'
  return undefined
}

/** The constructs micromark entered, from the events the hub compiles anyway. */
export function markdownConstructs(events: readonly Event[], input: string, originalOffset: (at: number) => number = at => at): Found[] {
  const found: Found[] = []
  let directive: Found | undefined
  for (const [kind, token] of events) {
    if (kind !== 'enter') continue
    const type: string = token.type
    const text = (): string => input.slice(token.start.offset, token.end.offset)
    if (type === 'directiveContainerName') directive = nameDirective(directive, text())
    const mapped = MARKDOWN_NODES[type]
    if (mapped === undefined) continue
    found.push({ construct: type, node: mapped, start: originalOffset(token.start.offset),
      end: originalOffset(token.end.offset) })
    if (type === 'directiveContainer') directive = found.at(-1)
  }
  return found
}

interface DjotPos { start: { offset: number }, end: { offset: number } }

function djotConstruct(value: object, inputLength: number): Found | undefined {
  const tag: unknown = Reflect.get(value, 'tag')
  const pos = Reflect.get(value, 'pos') as DjotPos | undefined
  if (pos === undefined) return undefined
  // Cleared, not deleted: a delete leaves each node in slow dictionary mode for the renderer.
  Reflect.set(value, 'pos', undefined)
  const node = typeof tag === 'string' ? DJOT_NODES[tag] : undefined
  if (node === undefined || typeof tag !== 'string') return undefined
  return { construct: tag, node, start: pos.start.offset, end: Math.min(pos.end.offset + 1, inputLength) }
}

/**
 * The constructs of a djot.js tree parsed with source positions, which are removed: the renderer would write them as
 * attributes. djot.js ends a range at its last character.
 */
export function djotConstructs(root: object, inputLength: number): Found[] {
  const found: Found[] = []
  const footnotes: unknown = Reflect.get(root, 'footnotes')
  const notes = footnotes !== null && typeof footnotes === 'object' ? Object.values(footnotes) as unknown[] : []
  // Walked last: the tree comes out in input order, and only notes, which may stand anywhere, need the sort.
  const pending: unknown[] = [...notes.reverse(), root]
  while (pending.length > 0) {
    const value = pending.pop()
    if (value === null || typeof value !== 'object') continue
    const children: unknown = Reflect.get(value, 'children')
    if (Array.isArray(children)) for (let index = children.length - 1; index >= 0; index--) pending.push(children[index])
    const entry = djotConstruct(value, inputLength)
    if (entry !== undefined) found.push(entry)
  }
  return notes.length === 0 ? found : found.sort((a, b) => a.start - b.start || b.end - a.end)
}

function countNodes(document: DocumentNode): Map<string, number> {
  const counts = new Map<string, number>()
  const pending: Node[] = [document]
  while (pending.length > 0) {
    const node = pending.pop()!
    // An angle autolink imports as an `autolink` node, or as a link where its text needs one; both count as `link`.
    const type = node.type === 'autolink' ? 'link' : node.type
    counts.set(type, (counts.get(type) ?? 0) + 1)
    forEachSlot(node, children => { for (const child of children) pending.push(child) })
  }
  return counts
}

/**
 * A node type counts as preserved when the tree holds one node of it for each construct that imports as it and no
 * finding names an element it is read from. The check is per type, so a construct lost anywhere leaves every
 * construct of its type unverified rather than claiming the wrong one.
 */
export function constructRecords(input: string, found: readonly Found[], document: DocumentNode,
  diagnostics: readonly ImportDiagnostic[]): ImportConstruct[] {
  if (found.length === 0) return []
  const expected = new Map<string, number>()
  for (const entry of found) expected.set(entry.node, (expected.get(entry.node) ?? 0) + 1)
  const counts = countNodes(document)
  const flagged = new Set(diagnostics.flatMap(entry => entry.foreignType === undefined ? [] : [entry.foreignType]))
  const verified = new Set<string>()
  for (const [node, count] of expected) {
    if (counts.get(node) === count && !(NODE_ELEMENTS[node] ?? []).some(element => flagged.has(element))) verified.add(node)
  }
  const bytes = byteOffsetTable(input)
  const at = (offset: number): number => bytes[Math.min(Math.max(offset, 0), input.length)] ?? 0
  return found.map(entry => ({ construct: entry.construct, node: entry.node,
    status: verified.has(entry.node) ? 'preserved' : 'unverified',
    range: { startOffset: at(entry.start), endOffset: at(entry.end) } }))
}
