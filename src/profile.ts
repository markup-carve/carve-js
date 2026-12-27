// The profiles of C2-H-129 and C2-H-163: a node outside the profile is written in its degraded form
// (C2-H-165). The profile is a render option and changes no tree (C2-H-121): the render applies it to the
// resolved tree, writes it, and puts every list back, so resolution has seen the whole tree.
import { definitionOf, renderDestination, unresolvedFallback } from './resolve-extension.ts'
import { pushReversed } from './arrays.ts'
import {
  type Block, type BlockQuoteNode, type CaptionNode, captionOf, DEFINITION_TYPES, type DocumentNode, type ExtensionDeclaration,
  type FootnoteRefNode, forEachSlot, type HeadingNode, type Inline,
  isBlockParent, isInlineParent, isQualifiedExtension, type LinkNode, type ListItemNode,
  type Node, type NodeHandlers, type NodeOfType, type ParagraphNode, SOURCE_ORDER,
  type TableCellNode, type TableNode, type TableRowNode, titleOf, type XrefNode,
} from './ast.ts'
import { isIndexEntry, plainText, sourcePlainText, taskText } from './ast-text.ts'
import { NODE_TABLE } from './ast-validate.ts'
import { addFinding, type Findings, walkPlaces } from './diagnostics.ts'
import { passesPolicy } from './html-attributes.ts'
import { onlyComments } from './comment-lines.ts'
import { listTableCaption } from './export/list-table.ts'
import { includeSource } from './include.ts'
import { type Settings } from './options.ts'
import { type ProfileRule, PROFILES } from './render-tables.ts'
import { type Resolution } from './resolve.ts'
import { writtenNotes } from './note-references.ts'
import { type Left, type Place, ProfileLosses } from './profile-losses.ts'
import type { ExtensionView } from './rendered-extensions.ts'
import { append } from './append.ts'

interface Descriptions {
  /** The list of an extension that holds the block. */
  around: ExtensionView | null
  /** Each filters one description; `around` is the list that holds its image. */
  waiting: { around: ExtensionView | null, filterThis: () => void }[]
}

interface ChangedList {
  before: Node[]
  /** What each node outside the profile became, in their order. */
  degraded: Node[][]
}

interface Filter {
  pending: (() => void)[]
  declarations: readonly ExtensionDeclaration[]
  name: string
  rule: ProfileRule
  losses: ProfileLosses
  /** The lists whose nodes the document writes at its top level, where a directive can place the notes (C2-H-093). */
  topLists: Set<readonly Node[]>
  /** Each list the filter changed, with what it held before, in the order of the changes. */
  undo: Map<Node[], ChangedList>
  /** The footnote references and inline footnotes inside degraded nodes: they write no reference. */
  gone: Set<Node>
  /** C2-H-177: the `#id` targets of the degraded headings, which write no id. */
  goneTargets: Set<string>
  /** C2-H-163: whether a link the profile keeps is written as the plain text of its children, so nothing in it degrades. */
  writesAsText: (node: Node) => boolean
  /** Whether the walk is in the text of a link, where C2-H-081 unwraps every link. */
  inLink: boolean
  textLinks: Set<Node>
  references: ReferenceTargets
  rootOwners?: number[]
  rootList?: DocumentNode['children']
  output: ProfileOutput
  titleLast: TitlePlace
  degradeInline: (node: Inline) => Inline[]
  /** C2-H-080: the long descriptions met in the block the filter is in, which HTML writes behind that block. */
  descriptions: Descriptions | null
  openings: Map<readonly Node[], number>
  /** The panels of the figure groups met. */
  panels: Set<Node>
}

/**
 * Only HTML writes the notes at a directive (C2-H-093), an inline note among them and a table caption before the rows.
 * The text exports write the caption of a figure group before its panels, and that of a panel before its host.
 */
export type ProfileOutput = 'html' | 'markdown' | 'text'

/** Whether the output writes the title of a node behind its children, asked again after the render, or undefined where it never does. */
export type TitlePlace = (node: Node) => (() => boolean) | undefined

export interface ProfileOptions {
  captureRootOwners?: boolean
  output?: ProfileOutput
  titleLast?: TitlePlace
  /** What stands for an inline node outside the profile; its text by default. */
  degradeInline?: (node: Inline) => Inline[]
  /** Makes the charge of derived text, which reports to the losses it is given. */
  charge?: (losses: Findings) => XrefCharge
}

/** What a profile did to a tree for one render. */
export interface ProfileRun {
  /** C2-H-205: what the profile degraded, to be merged into the losses of the render. */
  readonly losses: ProfileLosses
  /** Accessible names read from task items before their descendants degrade. */
  readonly taskLabels: ReadonlyMap<ListItemNode, string>
  /** The footnote references and inline footnotes that the degraded forms took out. */
  readonly gone: ReadonlySet<Node>
  /** C2-H-177: the targets of the headings that the profile degraded. */
  readonly goneTargets: ReadonlySet<string>
  /** The refused links whose children the profile left as they are, since the render writes their text. */
  readonly textLinks: ReadonlySet<Node>
  /** Source indexes of the blocks left by profile degradation, when requested. */
  readonly rootOwners?: readonly number[]
  /** What `list` held before the profile. */
  before(list: readonly Node[]): readonly Node[]
  /** Puts every list the profile changed back as it was. */
  restore(): void
}

// A node of these types renders nothing, so it has no degraded form and stays as it is.
const UNWRITTEN = ['comment', 'frontmatter', ...DEFINITION_TYPES]

/** The link text of each resolved cross-reference, as the render writes it. */
export type XrefTexts = Pick<ReadonlyMap<Node, string>, 'get'>

const NO_TEXTS: XrefTexts = new Map()
// The link text of each resolved cross-reference (C2-H-096), for the render that degrades.
let xrefTexts = NO_TEXTS
let smartTypography = true
let chargeXref: XrefCharge | undefined
/** Whether the filter reads a list again that another slot of the same extension shares: its references are charged. */
let chargedBefore = false

/** C2-H-201: draws the label of a degraded resolved cross-reference on the render's budget; false writes its key. */
export type XrefCharge = (node: XrefNode, text: string, again: boolean) => boolean | string

function profilePlainText(nodes: readonly Inline[]): string {
  return smartTypography ? plainText(nodes) : sourcePlainText(nodes)
}

// C2-H-165: the nodes with no children whose degraded text, at both levels, is not their plain text by C2-H-143.
const LEAF_TEXT: NodeHandlers<string> = {
  image: (node) => `[img: ${node.alt ?? ''}]`,
  comment: () => '',
  critic_comment: () => '',
  symbol: (node) => `:${node.name}:`,
  xref: resolvedXrefText,
  raw_inline: (node) => node.value,
}

function resolvedXrefText(node: XrefNode): string {
  if (node.href === undefined || unresolvedFallback(node)) return `</#${node.key}>`
  const text = xrefTexts.get(node) ?? ''
  const display = chargeXref?.(node, text, chargedBefore) ?? true
  return typeof display === 'string' ? display : display ? text : node.key
}

function leafText<T extends keyof NodeOfType>(type: T, node: NodeOfType[T]): string | undefined {
  return LEAF_TEXT[type]?.(node, undefined)
}

/** C2-H-165: the inline form keeps note spellings, whereas a degraded block omits notes and index entries. */
function degradedText(nodes: readonly Inline[], inline: boolean,
  onReference: (node: FootnoteRefNode, text: string) => string = (node, text) => `${text}[^${node.key}]`): string {
  const pending = [...nodes].reverse()
  let out = ''
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const leaf = leafText(node.type, node)
    if (leaf !== undefined) out += leaf
    else if (inline && node.type === 'footnote_ref') out = onReference(node, out)
    else if (isInlineParent(node) && (inline || (node.type !== 'inline_footnote' && !isIndexEntry(node)))) {
      const children = viewOf(node)
      pushReversed(pending, children)
    } else out += profilePlainText([node])
  }
  return out
}

/** C2-X-032, C2-H-165: a qualified inline extension degrades to the text of its fallback. */
function viewOf(node: Inline & { children: Inline[] }): readonly Inline[] {
  return node.type === 'inline_extension' && node.name.includes('.') ? node.fallback ?? node.children : node.children
}

/**
 * The text of `nodes`, in the inline forms of C2-H-165 (a link written as text) or the block forms; `texts` gives the link
 * texts of the cross-references where the caller has them.
 */
export function inlinesText(
  nodes: readonly Inline[], inline: boolean, texts?: XrefTexts, typography?: boolean, charge?: XrefCharge,
): string {
  const outer = xrefTexts
  const outerTypography = smartTypography
  const outerCharge = chargeXref
  if (texts !== undefined) xrefTexts = texts
  if (typography !== undefined) smartTypography = typography
  if (charge !== undefined) chargeXref = charge
  try {
    return degradedText(nodes, inline)
  } finally {
    xrefTexts = outer
    smartTypography = outerTypography
    chargeXref = outerCharge
  }
}

function joined(nodes: readonly Node[], prefix: string): string {
  const parts: string[] = []
  for (const node of nodes) {
    const text = UNWRITTEN.includes(node.type) ? '' : blockText(node)
    if (text !== '') parts.push(prefix + text)
  }
  return parts.join(' ')
}

function withoutLineEnd(value: string): string {
  return value.endsWith('\n') ? value.slice(0, -1) : value
}

/** The text of the title and of the blocks of a container, joined by spaces. */
function containerText(node: Node): string {
  const title = node.type === 'block_extension' ? listTableCaption(node) : titleOf(node)
  const caption = captionOf(node)
  const rest = [node.type === 'block_extension' ? joined(node.fallback, '') : 'children' in node ? joined(node.children, '') : '',
    caption === undefined ? '' : blockText(caption)]
  return [title === undefined ? '' : inlinesText(title, false), ...rest].filter((part) => part !== '').join(' ')
}

/** A quote whose blocks leave no text leaves none either. */
function quoteText(node: BlockQuoteNode): string {
  const text = joined(node.children, '')
  return text === '' ? '' : `> ${text}`
}

function headingText(node: HeadingNode): string {
  return `${'#'.repeat(node.level)} ${inlinesText(node.children, false)}`
}

function rowText(node: TableRowNode): string {
  return node.children.filter((cell) => cell.span === undefined).map(blockText).join(' | ')
}

// C2-H-165: the blocks whose degraded text is not that of their content alone: the mark of the kind stands in it.
const MARKED_TEXT: NodeHandlers<string> = {
  heading: headingText,
  block_quote: quoteText,
  list: (node) => joined(node.children, '- '),
  thematic_break: () => '---',
  code_block: (node) => withoutLineEnd(node.value),
  raw_block: (node) => withoutLineEnd(node.value),
  table_row: rowText,
  include: (node) => includeSource(node),
  // A degraded admonition or directive keeps its title, as a div does.
  div: containerText,
  admonition: containerText,
  directive: containerText,
}

function markedText<T extends keyof NodeOfType>(type: T, node: NodeOfType[T]): string | undefined {
  return MARKED_TEXT[type]?.(node, undefined)
}

/** The text a degraded block leaves; a captioned block leaves the text of its caption behind its own (C2-H-165). */
function blockText(node: Node): string {
  const caption = degradedCaption(node)
  if (caption === undefined) return ownText(node)
  return [ownText(node), blockText(caption)].filter((part) => part !== '').join(' ')
}

function ownText(node: Node): string {
  const marked = markedText(node.type, node)
  if (marked !== undefined) return marked
  return isInlineParent(node) ? inlinesText(node.children, false) : containerText(node)
}

/** C2-A-082: the caption of an image paragraph, a math block, a code block or a quote, which HTML writes as a `<figure>`. */
function captionedLeaf(node: Node): CaptionNode | undefined {
  return node.type === 'paragraph' || node.type === 'code_block' || node.type === 'block_quote' ? node.caption : undefined
}

/**
 * The caption a degraded block writes after its own text (C2-H-165): that of a captioned leaf, and that of an
 * unexpanded include, which C2-N-074 writes as a degraded block's caption.
 */
function degradedCaption(node: Node): CaptionNode | undefined {
  return node.type === 'include' && node.children === undefined ? node.caption : captionedLeaf(node)
}

function textParagraph(text: string): ParagraphNode[] {
  return text === '' ? [] : [{ type: 'paragraph', children: [{ type: 'text', value: text }] }]
}

/** A table keeps one line per row, with a hard break between the rows. C2-H-165: a table that leaves no text is dropped. */
function tableParagraph(node: TableNode): ParagraphNode[] {
  const out: Inline[] = []
  let text = false
  for (const group of node.children) {
    if (group.type === 'comment') continue
    for (const row of group.children) {
      if (row.type !== 'table_row') continue
      if (out.length > 0) out.push({ type: 'hard_break' })
      const value = rowText(row)
      if (value !== '') text = true
      out.push({ type: 'text', value })
    }
  }
  return text ? [{ type: 'paragraph', children: out }] : []
}

/**
 * C2-H-165: the blocks a degraded block becomes. A block with a mark of its kind and a leaf block give one
 * paragraph of their text; any other block that holds blocks gives those blocks in their degraded forms, in order.
 */
function degradedBlocks(node: Node): ParagraphNode[] {
  // C2-H-165: a table keeps its caption, with its number, as a paragraph below its rows.
  if (node.type === 'table') return [...tableParagraph(node), ...(node.caption === undefined ? [] : degradedBlocks(node.caption))]
  if (node.type === 'line_block') return textParagraph(joined(node.children, ''))
  const caption = degradedCaption(node)
  if (caption !== undefined) return [...textParagraph(ownText(node)), ...degradedBlocks(caption)]
  if (node.type in MARKED_TEXT || isInlineParent(node) || !('children' in node)) return textParagraph(blockText(node))
  // The fallback of a list table does not hold its caption, so it degrades as the div it claimed.
  if (node.type === 'block_extension' && listTableCaption(node).length > 0) return textParagraph(containerText(node))
  const out: ParagraphNode[] = []
  // C2-H-165: a block extension gives the blocks of its fallback.
  const blocks: readonly Node[] = node.type === 'block_extension' ? node.fallback : node.children
  for (const child of blocks) if (!UNWRITTEN.includes(child.type)) append(out, degradedBlocks(child))
  const groupCaption = captionOf(node)
  if (groupCaption !== undefined) append(out, degradedBlocks(groupCaption))
  return out
}

function degradedInline(node: Inline): Inline[] {
  // C2-H-165, C2-H-019: an editorial comment gives no text and still counts as a comment of its paragraph.
  if (node.type === 'critic_comment') return [{ type: 'comment', form: 'braced', value: node.value }]
  const text = degradedText([node], true)
  return text === '' ? [] : [{ type: 'text', value: text }]
}

/** The text of an inline node outside the profile, with the footnote references in it, whose mark is text of its own. */
export function degradedParts(node: Inline): Inline[] {
  const out: Inline[] = []
  const flush = (text: string): void => { if (text !== '') out.push({ type: 'text', value: text }) }
  flush(degradedText([node], true, (reference, text) => {
    flush(text)
    // Without its attributes and its note, a reference writes its mark.
    out.push({ type: 'footnote_ref', namespace: reference.namespace, key: reference.key })
    return ''
  }))
  return out
}

/** Notes the footnote references and inline footnotes inside the degraded node `node`. */
function noteGone(filter: Filter, root: Node): void {
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'footnote_ref' || node.type === 'inline_footnote') filter.gone.add(node)
    if (node.type === 'heading') {
      const id = node.attrs?.id ?? node.generatedId
      if (id !== undefined) filter.goneTargets.add(`#${id}`)
    }
    forEachSlot(node, (nodes) => { for (const child of nodes) pending.push(child) }, undefined, filter.declarations)
  }
}

/** An item stays an item, as its list expects. C2-H-166: it keeps its `<li>`, so its source line stays (C2-H-016). */
function degradedItem(node: ListItemNode): ListItemNode[] {
  const children: Block[] = []
  for (const child of node.children) if (!UNWRITTEN.includes(child.type)) append(children, degradedBlocks(child))
  const item: ListItemNode = { type: 'list_item', children }
  if (node.pos !== undefined) item.pos = node.pos
  return [item]
}

/** C2-H-163: the deny list of the axis, then its allow list, then the nesting bound. */
/** C2-H-163: whether the profile `rule` admits nodes of `type`, the bound of nesting aside. */
export function admitsType(rule: ProfileRule, type: string, block: boolean): boolean {
  if ((block ? rule.deniedBlock : rule.deniedInline)?.includes(type) === true) return false
  const allowed = block ? rule.allowedBlock : rule.allowedInline
  return allowed === null || allowed.includes(type)
}

function profileType(node: Node, block: boolean): string {
  // C2-H-163: a captioned block is tested as its `<figure>`, a type that no allow list names.
  return block && captionedLeaf(node) !== undefined ? 'figure' : node.type
}

/** C2-H-166: a list item belongs to its list; only a block container consumes a nesting level. */
function containerLevel(node: Node): number {
  return node.type === 'list' || (isBlockParent(node) && node.type !== 'list_item') ? 1 : 0
}

function isOutside(filter: Filter, node: Node, block: boolean, depth: number): boolean {
  const rule = filter.rule
  const type = profileType(node, block)
  const denied = block ? rule.deniedBlock : rule.deniedInline
  if (denied?.includes(type) === true) return true
  const allowed = block ? rule.allowedBlock : rule.allowedInline
  if (allowed !== null && !allowed.includes(type)) return true
  return rule.maxNesting >= 0 && depth + containerLevel(node) > rule.maxNesting
}

function degradationMessage(filter: Filter, node: Node, block: boolean): string {
  const type = profileType(node, block)
  if (!admitsType(filter.rule, type, block)) {
    return `Degraded a construct the profile "${filter.name}" does not allow: ${type}.`
  }
  return `Degraded ${type} because it exceeds the nesting limit of profile "${filter.name}"; ` +
    'move it to a shallower level or use a profile that permits the depth.'
}

/** C2-H-165: reports `node`, which the profile takes out. */
function reportDegraded(filter: Filter, node: Node, block: boolean, left: Left): void {
  const message = degradationMessage(filter, node, block)
  addFinding(filter.losses.found, node, { code: 'profile-construct-degraded', severity: 'warning', channel: 'render-loss', message })
  filter.losses.settle(left)
}

/**
 * Keeps an unwritten node as it is: a definition still resolves the references to it. The body of a note is
 * filtered where the profile has notes; elsewhere no reference is left to write it.
 */
function filterUnwritten(filter: Filter, node: Node, block: boolean, depth: number): void {
  const outside = isOutside(filter, node, block, depth)
  if (node.type === 'footnote' && !outside) filterNote(filter, node, depth + containerLevel(node))
  // C2-H-163, C2-H-165: a definition, comment or frontmatter outside the profile is still reported; C2-H-178 exempts `abbreviation_def`.
  if (outside && node.type !== 'abbreviation_def') {
    reportDegraded(filter, node, block, { owner: node, nodes: [node], visit: filter.losses.reached })
  }
}

/**
 * Filters one list in place. Its nodes stand `depth` levels below the children of the document.
 * `degrade` gives the nodes that replace one outside the profile; `block` names the axis of the list.
 */
function filterList<N extends Node>(
  filter: Filter, owner: Node, list: N[], block: boolean, depth: number, degrade: (node: N) => N[],
): void {
  const kept: N[] = []
  // Two slots can share a list. The second visit reads what it held and changes nothing.
  const seen = filter.undo.get(list)
  const nodes = (seen?.before as N[] | undefined) ?? list
  const degraded: N[][] = []
  let visit = 0
  let next = 0
  const advance = (): void => {
    if (next === nodes.length) {
      if (degraded.length > 0 && seen === undefined) replaceList(filter, list, kept, degraded)
      return
    }
    const index = next++
    const node = nodes[index]!
    filter.pending.push(advance)
    filter.losses.meet(node)
    if (UNWRITTEN.includes(node.type)) filterUnwritten(filter, node, block, depth)
    else if (isOutside(filter, node, block, depth)) {
      // C2-H-165: one report for the degraded node, which stays in the tree; the nodes inside it are not reported again.
      if (degraded.length === 0) visit = filter.losses.reached
      // The second visit draws on the budget again, but names the nodes that the first one put in the list.
      const own = degradedAt(filter, node, degrade)
      const out = (seen?.degraded[degraded.length] as N[] | undefined) ?? own
      const left: Left = { owner, nodes: out, visit }
      if (out.length === 0) left.dropped = { list, at: kept.length }
      reportDegraded(filter, node, block, left)
      noteGone(filter, node)
      for (const part of out) {
        filter.losses.meet(part)
        kept.push(part)
      }
      rememberRoot(filter, list, index, out.length)
      degraded.push(out)
      return
    } else if (!filter.inLink && filter.writesAsText(node)) {
      keepTextLink(filter, node)
    } else {
      enterLink(filter, node)
      notePlacement(filter, list, node)
      placeBlockDescriptions(filter, owner, node, index, nodes)
      filterNode(filter, node, depth + containerLevel(node))
    }
    kept.push(node)
    rememberRoot(filter, list, index, 1)
  }
  advance()
}

/** What `node` leaves. A renderer can copy it, and in HTML the position of `node` tells the copies of equal texts apart. */
function degradedAt<N extends Node>(filter: Filter, node: N, degrade: (node: N) => N[]): N[] {
  const out = degrade(node)
  if (filter.output !== 'html' || filter.losses.around === null || node.pos === undefined) return out
  for (const part of out) {
    const text: Node | undefined = part.type === 'paragraph' ? part.children[0] : part
    if (text?.type === 'text') text.pos ??= node.pos
  }
  return out
}

function placeBlockDescriptions(filter: Filter, owner: Node, node: Node, at: number, nodes: readonly Node[]): void {
  if (filter.descriptions !== null && endsBlock(filter, owner, node, at, nodes)) placeDescriptions(filter, node)
}

/**
 * Whether HTML writes `node`, at the index `at` of the block list `nodes` of `owner`, as a block of its own. The parts of a list
 * or a table and the text that opens an item stand inside the lines of the block around them.
 */
function endsBlock(filter: Filter, owner: Node, node: Node, at: number, nodes: readonly Node[]): boolean {
  if (!NODE_TABLE.BLOCKS.includes(node.type)) return false
  if (owner.type === 'figure_group') return node.type === 'table' || captionedLeaf(node) === undefined
  if (owner.type !== 'list_item' && owner.type !== 'table_cell' && owner.type !== 'definition_description') return true
  return openingText(filter, owner, nodes) !== at
}

/** The index in `nodes` of the paragraph that HTML writes on the line of `owner`, or -1. Found once per list. */
function openingText(filter: Filter, owner: Node, nodes: readonly Node[]): number {
  const known = filter.openings.get(nodes)
  if (known !== undefined) return known
  const at = nodes.findIndex(isWritten)
  const first = nodes[at]
  const alone = owner.type !== 'definition_description' || !nodes.slice(at + 1).some(isWritten)
  const opening = first?.type === 'paragraph' && first.caption === undefined && first.role !== 'image' && alone ? at : -1
  filter.openings.set(nodes, opening)
  return opening
}

/** C2-H-019: a paragraph of comments writes nothing, one of breaks alone writes them. */
function isWritten(node: Node): boolean {
  if (node.type !== 'paragraph') return !UNWRITTEN.includes(node.type)
  return node.children.length > 0 && !onlyComments(node.children)
}

/** HTML writes the long descriptions of the images in `block` behind it, those in its inline extensions among them. */
function placeDescriptions(filter: Filter, block: Node): void {
  const outer = filter.descriptions
  if (outer === null) return
  const { losses, pending } = filter
  const visit = losses.reached
  const own: Descriptions = filter.descriptions = { around: losses.around, waiting: [] }
  pending.push(() => {
    filter.descriptions = outer
    if (own.waiting.length === 0) return
    const behind: Left = { owner: block, nodes: [block], visit }
    // The renderer of an extension orders the images in it, so its descriptions share one place behind the block.
    const places = new Map<number, Place>()
    pushReversed(pending, own.waiting.map(({ around, filterThis }) => () => {
      if (around !== null && around !== own.around) {
        const { start } = outermost(around, own.around)
        const place = places.get(start) ?? losses.place()
        places.set(start, place)
        pending.push(losses.enterDescription(around, { place, block: behind }))
      }
      filterThis()
    }))
  })
}

/** The list around `view` that stands directly in `outer`. */
function outermost(view: ExtensionView, outer: ExtensionView | null): ExtensionView {
  let around = view
  while (around.above !== null && around.above !== outer) around = around.above
  return around
}

/** C2-H-177: finds the references that lose their target because the profile takes out the heading. */
class ReferenceTargets {
  private readonly headings = new Set<string>()
  /** The nodes in the note bodies that the profile leaves unwritten. */
  private readonly unwritten = new Set<Node>()
  /** The nodes in the includes that the profile takes out, their notes among them. */
  private readonly degraded = new Set<Node>()
  private readonly keepsHeadings: boolean
  private readonly keepsNotes: boolean
  private readonly keepsIncludes: boolean
  private readonly resolution: Resolution
  private readonly declarations: readonly ExtensionDeclaration[]

  constructor(rule: ProfileRule, resolution: Resolution, declarations: readonly ExtensionDeclaration[]) {
    this.keepsHeadings = admitsType(rule, 'heading', true)
    this.keepsNotes = admitsType(rule, 'footnote', true)
    this.keepsIncludes = admitsType(rule, 'include', true)
    this.resolution = resolution
    this.declarations = declarations
  }

  /** Takes every node of the document, a parent before its children. */
  meet(node: Node): void {
    if (this.keepsHeadings) return
    if (this.unwritten.has(node) || (!this.keepsNotes && node.type === 'footnote' && !this.degraded.has(node))) {
      this.markBelow(node, this.unwritten)
      return
    }
    if (!this.keepsIncludes && node.type === 'include') this.markBelow(node, this.degraded)
    if (node.type === 'heading') {
      const id = node.attrs?.id ?? node.generatedId
      if (id !== undefined) this.headings.add(`#${id}`)
    }
  }

  private markBelow(node: Node, marked: Set<Node>): void {
    forEachSlot(node, (nodes) => { for (const child of nodes) marked.add(child) }, undefined, this.declarations)
  }

  loses(node: LinkNode, href: string): boolean {
    return node.key !== undefined && this.headings.has(href) && definitionOf(this.resolution, node) === undefined
  }
}

/** C2-H-085, C2-H-177: an unresolved reference is no link, nor is a reference to a heading that the profile takes out. */
function enterLink(filter: Filter, node: Node): void {
  if (node.type !== 'link' || filter.inLink) return
  const href = linkDestination(node)
  if (href === undefined || filter.references.loses(node, href)) return
  filter.pending.push(() => { filter.inLink = false })
  filter.inLink = true
}

function keepTextLink(filter: Filter, node: Node): void {
  // A text-only link writes no nested references, so they cannot keep notes live.
  noteGone(filter, node)
  filter.textLinks.add(node)
  // C2-H-201: its cross-reference labels draw on the budget here, in output order, and the render reuses the result.
  if (chargeXref !== undefined && isInlineParent(node)) inlinesText(node.children, true)
  filter.losses.settle({ owner: node, nodes: [node], visit: filter.losses.reached })
}

/** C2-H-205: the body of a note is reported where the notes stand. */
function filterNote(filter: Filter, node: Node, depth: number): void {
  filter.pending.push(filter.losses.enterNote(node))
  filterNode(filter, node, depth)
}

function replaceList<N extends Node>(filter: Filter, list: N[], kept: readonly N[], degraded: N[][]): void {
  filter.undo.set(list, { before: [...list], degraded })
  list.length = 0
  for (const node of kept) list.push(node)
}

/** C2-H-093: the first directive at the top level places the notes, behind its own content. HTML writes an inline note with them. */
function notePlacement(filter: Filter, list: readonly Node[], node: Node): void {
  if (node.type === 'inline_footnote' && filter.output === 'html') {
    filter.pending.push(filter.losses.enterNote(node))
    placeDescriptions(filter, node)
  }
  if ((node.type !== 'include' && node.type !== 'directive') || !filter.topLists.has(list)) return
  if (node.type === 'include' && node.children !== undefined) filter.topLists.add(node.children)
  if (node.type === 'directive' && node.kind === 'footnotes') filter.pending.push(() => { filter.losses.placeNotes() })
}

function rememberRoot(filter: Filter, list: Node[], index: number, count: number): void {
  if (filter.rootList !== list || filter.rootOwners === undefined) return
  for (let at = 0; at < count; at++) filter.rootOwners.push(index)
}

function linkDestination(node: LinkNode): string | undefined {
  return node.key === undefined ? node.href : renderDestination(node).href
}

/** C2-H-163: a resolved link whose destination fails the URL policy; an unresolved reference keeps its brackets. */
function isDeniedLink(node: Node, policy: Pick<Settings, 'allowed' | 'denied'>): boolean {
  if (node.type !== 'link') return false
  const href = linkDestination(node)
  return href !== undefined && !passesPolicy(policy, href)
}

/** Whether the profile writes `node`, a type inside it that stands outside any link, as text: its destination is refused. */
export function writesAsRefusedText(settings: Settings, node: Node): boolean {
  return writesLinkText(settings.profile, node, settings) ||
    (settings.profile === 'comment' && node.type === 'autolink' && !passesPolicy(settings, node.href))
}

export function admitsInline(settings: Settings, type: Inline['type']): boolean {
  const rule = PROFILES.get(settings.profile)
  return rule === undefined || admitsType(rule, type, false)
}

function writesLinkText(name: string, node: Node, policy: Pick<Settings, 'allowed' | 'denied'>): boolean {
  return name === 'comment' && isDeniedLink(node, policy)
}

/** A member keeps its place: every profile allows the members of the constructs it allows. */
function keep<N extends Node>(node: N): N[] {
  return [node]
}

/** C2-H-129: filters the children of `node`, whose nodes stand at `depth`, by the kind of list they make. */
function filterChildren(filter: Filter, node: Node, depth: number): void {
  if (isInlineParent(node)) filterList<Inline>(filter, node, node.children, false, depth, filter.degradeInline)
  else if (node.type === 'list') filterList(filter, node, node.children, true, depth, degradedItem)
  else if (node.type === 'document' || node.type === 'include') {
    filterList<DocumentNode['children'][number]>(filter, node, node.children ?? [], true, depth, degradedBlocks)
  }
  else if (isBlockParent(node)) filterList<Block>(filter, node, node.children, true, depth, degradedBlocks)
  else if (node.type === 'table_cell') {
    filterList<TableCellNode['children'][number]>(filter, node, node.children, true, depth, degradedBlocks)
  }
  else if ('children' in node) filterList<Node>(filter, node, node.children, true, depth, keep)
}

/**
 * Filters the lists of `node`, whose nodes stand at `depth`: every slot that holds nodes (C2-A-024),
 * the fallback and the named slots of an extension included, which the renderer writes too.
 */
function isBlockSlot(node: Node, step: string, nodes: readonly Node[]): boolean {
  if (step === 'longDescription' || step === 'metadata/abstract' || step.startsWith('metadata/headers/') ||
    step.startsWith('metadata/footers/') || (node.type === 'block_extension' && step === 'fallback')) return true
  return (step.startsWith('metadata/fields/') || step.startsWith('slots/')) && nodes[0] !== undefined &&
    NODE_TABLE.BLOCKS.includes(nodes[0].type)
}

function filterNode(filter: Filter, node: Node, depth: number): void {
  const slots: (() => void)[] = []
  const met = new Set<readonly Node[]>()
  const start = filter.losses.reached
  const titleLast = 'title' in node ? filter.titleLast(node) : undefined
  const title = titleLast === undefined ? undefined : filter.losses.watchTitle(titleLast)
  const captionFirst = node.type === 'table' ? filter.output === 'html'
    : filter.output === 'text' && (node.type === 'figure_group' || filter.panels.has(node))
  let reached = 0
  if (node.type === 'figure_group') for (const panel of node.children) filter.panels.add(panel)
  forEachSlot(node, (nodes, step, single) => {
    slots[captionFirst && step === 'caption' ? 'unshift' : 'push'](() => {
      if (reached++ > 0) title?.turn()
      // C2-H-201: metadata is never written, so its cross-references draw nothing on the budget. An export leaves out a description.
      const isUnwritten = step === 'longDescription' && filter.output !== 'html'
      if (isUnwritten) filter.pending.push(filter.losses.enterUnwritten())
      if (isUnwritten || step.startsWith('metadata/')) {
        const outer = chargeXref
        filter.pending.push(() => { chargeXref = outer })
        chargeXref = undefined
      }
      if (isQualifiedExtension(node)) {
        const repeats = met.has(nodes)
        met.add(nodes)
        const outer = chargedBefore
        filter.pending.push(() => { chargedBefore = outer }, filter.losses.enterSlot(node, step, start))
        chargedBefore ||= repeats
      }
      else if (step === 'caption') filter.pending.push(filter.losses.enterCaption(node))
      else if (step === 'title') filter.pending.push(filter.losses.enterTitle())
      const filterThis = (): void => { filterSlot(filter, node, depth, nodes as Node[], step, single) }
      if (step === 'longDescription' && filter.descriptions !== null) {
        filter.descriptions.waiting.push({ around: filter.losses.around, filterThis })
      } else filterThis()
    })
  }, 'title' in node && titleLast?.() !== true ? SOURCE_ORDER : undefined, filter.declarations)
  if (title !== undefined) filter.pending.push(title.leave)
  pushReversed(filter.pending, slots)
}

function filterSlot(filter: Filter, node: Node, depth: number, list: Node[], step: string, single: boolean): void {
  if (step === 'children') filterChildren(filter, node, depth)
  else if (single) filterNode(filter, list[0]!, depth + containerLevel(list[0]!))
  else if (step === 'pairs' || step === 'columns') {
    for (const child of [...list].reverse()) filterNode(filter, child, depth + containerLevel(child))
  }
  else if (isBlockSlot(node, step, list)) {
    filterList<Block>(filter, node, list as Block[], true, depth, degradedBlocks)
  }
  else filterList<Inline>(filter, node, list as Inline[], false, depth, filter.degradeInline)
}

/**
 * C2-H-129: replaces every node of `document` that is outside the profile by its degraded form,
 * in place, and records a loss for each one. The children of the document stand at depth 0, as in 0.1. The
 * render calls `restore` when it has written the tree (C2-H-121).
 */
export function applyProfile(
  document: DocumentNode, name: string, rule: ProfileRule, resolution: Resolution, texts: ReadonlyMap<Node, string>,
  policy: Pick<Settings, 'allowed' | 'denied' | 'smartTypography'>,
  { captureRootOwners = false, output = 'html', titleLast = () => undefined, charge, degradeInline = degradedInline }: ProfileOptions = {},
): ProfileRun {
  const taskLabels = new Map<ListItemNode, string>()
  const references = new ReferenceTargets(rule, resolution, document.extensions ?? [])
  let describes = false
  walkPlaces(document, ({ node }) => {
    references.meet(node)
    if (node.type === 'image' && node.longDescription !== undefined) describes = true
    if (node.type === 'list_item' && node.task !== undefined) taskLabels.set(node, taskText(node.children, document.extensions ?? []))
  })
  const filter: Filter = {
    pending: [], name, rule, losses: new ProfileLosses(), topLists: new Set(output === 'html' ? [document.children] : []),
    declarations: document.extensions ?? [], undo: new Map(), gone: new Set(), goneTargets: new Set(),
    inLink: false, textLinks: new Set(), references,
    writesAsText: (node) => writesLinkText(name, node, policy), output, titleLast, degradeInline, panels: new Set(),
    descriptions: describes && output === 'html' ? { around: null, waiting: [] } : null, openings: new Map(),
    ...(captureRootOwners ? { rootOwners: [], rootList: document.children } : {}),
  }
  const outerTypography = smartTypography
  xrefTexts = texts
  smartTypography = policy.smartTypography
  chargeXref = charge?.(filter.losses.found)
  try {
    filterNode(filter, document, 0)
    for (let task = filter.pending.pop(); task !== undefined; task = filter.pending.pop()) task()
  } finally {
    xrefTexts = NO_TEXTS
    smartTypography = outerTypography
    chargeXref = undefined
    chargedBefore = false
  }
  return {
    losses: filter.losses,
    taskLabels,
    gone: filter.gone,
    goneTargets: filter.goneTargets,
    textLinks: filter.textLinks,
    ...(filter.rootOwners === undefined ? {} : { rootOwners: filter.rootOwners }),
    before: (list) => filter.undo.get(list as Node[])?.before ?? list,
    restore: () => {
      // The lists are put back from the last change on, so a list inside a degraded part comes back before its parent.
      for (const [list, { before }] of [...filter.undo].reverse()) {
        list.length = 0
        for (const node of before) list.push(node)
      }
    },
  }
}

/**
 * The resolution as the render sees it under a profile: a note keeps its number, and only the
 * references that the degraded forms left write a backlink. A note with none writes nothing.
 */
export function liveResolution(resolution: Resolution, { gone, goneTargets, textLinks }: ProfileRun): Resolution {
  if (gone.size === 0 && goneTargets.size === 0) return textLinks.size === 0 ? resolution : { ...resolution, textLinks }
  return { ...resolution, notes: writtenNotes(resolution.notes, gone), goneTargets, textLinks }
}
