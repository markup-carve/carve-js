// What the writer writes nothing for: blank content, the item, description or term that holds only such content (C2-W-057),
// and the blank blocks and line breaks that open a body, a heading or a term with content behind them (C2-W-117). With
// `crs`, a line of one CR is blank too: the line ending takes that CR (C2-W-016). It is off where the writer writes back
// the parse of a source.
import {
  type Block, type DefinitionDescriptionNode, type DefinitionTermNode, type HeadingNode, type Inline, isQualifiedExtension,
  type ListItemNode, type Node, type ParagraphNode, type TextNode,
} from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import { omittedPair } from './write-pairs.ts'

export type BodyHost = ListItemNode | DefinitionDescriptionNode | DefinitionTermNode

/** What the written line holds so far: nothing, one CR that its line ending takes if it stays the last, or content. */
type Line = 'blank' | 'cr' | 'content'

function isHost(node: Node): node is BodyHost {
  return node.type === 'list_item' || node.type === 'definition_description' || node.type === 'definition_term'
}

/** Reads `value` behind `line` up to its first content, with the length up to the last line break that was read. */
function readText(value: string, line: Line, crs: boolean): { line: Line, opened: number } {
  let opened = 0
  for (let at = 0; at < value.length; at++) {
    const char = value[at]
    if (char === '\n') {
      line = 'blank'
      opened = at + 1
    } else if (char === '\r' && crs && line === 'blank') line = 'cr'
    else if (char !== ' ' && char !== '\t') return { line: 'content', opened }
  }
  return { line, opened }
}

/** The line behind the inline `node`, which `line` stands in front of. */
function lineBehind(node: Node, line: Line, crs: boolean): Line {
  if (node.type === 'text') return readText(node.value, line, crs).line
  if (node.type === 'soft_break') return 'blank'
  if (node.type === 'ruby' && node.pairs.length === 0) return crs ? line : 'content'
  const held = inner(node)
  if (held !== null) return lineBehindAll(held.nodes, line, crs)
  return node.type !== 'inline_extension' && omittedPair(node) ? line : 'content'
}

function lineBehindAll(nodes: readonly Node[], line: Line, crs: boolean): Line {
  for (const node of nodes) {
    line = lineBehind(node, line, crs)
    if (line === 'content') return line
  }
  return line
}

/** Whether the inline `nodes` leave each of their lines empty. */
export function isBlank(nodes: readonly Node[], crs: boolean): boolean {
  return lineBehindAll(nodes, 'blank', crs) !== 'content'
}

/** Whether `node` is a text without a line break. */
function isOneLine(node: Node | undefined): node is TextNode {
  return node?.type === 'text' && !node.value.includes('\n')
}

/** The inline `nodes` in the order they are written, without the nodes that write only their content: `null` ends a line. */
function* written(nodes: readonly Node[]): Generator<Node | string | null> {
  for (const node of nodes) {
    const held = inner(node)
    if (held !== null) yield* written(held.nodes)
    else if (node.type === 'soft_break') yield null
    else if (node.type !== 'text') yield node
    else {
      for (const [at, line] of node.value.split('\n').entries()) {
        if (at > 0) yield null
        yield line
      }
    }
  }
}

function behindPiece(piece: Node | string, line: Line): Line | 'comment' {
  if (typeof piece === 'string') return readText(piece, line, true).line
  return line === 'blank' && piece.type === 'comment' && piece.form === 'line' ? 'comment' : lineBehind(piece, line, true)
}

/**
 * Whether the attribute line of the paragraph `node` stands in front of an empty line, where it reads as text. It belongs to what
 * follows the comment lines behind it. The breaks that open a paragraph with content behind them count where `keepsBreaks`:
 * elsewhere the writer may leave them out.
 */
export function losesAttributeLine({ children }: ParagraphNode, keepsBreaks: boolean): boolean {
  const [only] = children
  if (children.length === 1 && isOneLine(only)) return readText(only.value, 'blank', true).line !== 'content'
  return opensEmpty(children, keepsBreaks)
}

/** Whether the first line of the inline `nodes` behind their comment lines is empty. */
function opensEmpty(nodes: readonly Node[], keepsBreaks: boolean): boolean {
  let line: Line | 'comment' = 'blank'
  let isFirst = true
  for (const piece of written(nodes)) {
    if (piece === null) {
      if (line !== 'comment') {
        if (keepsBreaks || (isFirst && line === 'cr')) return true
        isFirst = false
      }
      line = 'blank'
    } else if (line !== 'comment') {
      line = behindPiece(piece, line)
      if (line === 'content') return false
    }
  }
  return true
}

/** The soft breaks of the inline `nodes`, each with what the line in front of it holds, and what the last line holds. */
function readLines(nodes: readonly Node[]): { breaks: Node[], lines: Line[] } {
  const breaks: Node[] = []
  const lines: Line[] = ['blank']
  for (const node of nodes) {
    const at = lines.length - 1
    if (node.type === 'soft_break') {
      breaks.push(node)
      lines.push('blank')
    } else if (lines[at] !== 'content') lines[at] = lineBehind(node, lines[at]!, true)
  }
  return { breaks, lines }
}

/** The soft breaks in the blank lines that open and end the inline `nodes`. The one break beside a lone CR goes with the CR. */
export function edgeBreaks(nodes: readonly Node[]): Node[] {
  const { breaks, lines } = readLines(nodes)
  const first = lines.indexOf('content')
  if (first < 0) return breaks
  const last = lines.lastIndexOf('content')
  const opening = first === 1 && lines[0] === 'cr' ? [] : breaks.slice(0, first)
  const ending = last === lines.length - 2 && lines[last + 1] === 'cr' ? [] : breaks.slice(last)
  return [...opening, ...ending]
}

/** Whether a line of one CR is blank in a plain paragraph, in one with an attribute line, and behind the marker of a heading. */
interface CrLines {
  plain: boolean
  attributed: boolean
  heading: boolean
  /** Whether an attribute line is content where only blank lines follow it, as it is written there. */
  keepsAttributes: boolean
}

/** Whether the attribute line of the blank paragraph `node` is written. One of blanks alone is left out with it. */
function writesLine({ children }: ParagraphNode): boolean {
  return children.some((child) => child.type !== 'text' || child.value.includes('\n')) ||
    (children.length > 0 && children.every((child) => child.type === 'text' && child.value === ''))
}

const PLAIN_ID = /^[A-Za-z][A-Za-z0-9]*$/

/** Whether the paragraph `node` has attributes or a language that its attribute line can spell. */
export function hasAttributeLine(node: ParagraphNode): boolean {
  if (node.attrs === undefined && node.lang === undefined) return false
  // A plain id always has a spelling, so the block need not be built.
  return PLAIN_ID.test(node.attrs?.id ?? '') || braceBlock(node) !== ''
}

/** Whether the block `node` writes nothing. */
function isBare(node: Block, crs: CrLines): boolean {
  if (node.type === 'paragraph') {
    if (node.caption !== undefined || !isBlank(node.children, crs.plain)) return false
    if (crs.keepsAttributes) return !(writesLine(node) && hasAttributeLine(node))
    return crs.attributed === crs.plain || isBlank(node.children, crs.attributed) || !hasAttributeLine(node)
  }
  if (node.type === 'heading') return isBlank(node.children, crs.heading)
  if (node.type === 'list' || node.type === 'definition_list') return node.children.length === 0
  return unwrapped(node)?.nodes.every((held) => isBare(held, crs)) ?? false
}

/**
 * The lines of one CR in the blocks of `host`. No comment stands in for the content of a footnote (C2-W-057): there the marker of a
 * heading is written, and an attribute line where nothing else keeps the footnote, in front of a CR or else of a line break.
 */
function crLinesIn(host: { type: Node['type'], children: readonly Block[] }, crs: boolean): CrLines {
  const lines = { plain: crs, attributed: crs, heading: crs && host.type !== 'footnote', keepsAttributes: false }
  if (!crs || host.type !== 'footnote' || !host.children.every((block) => isBare(block, lines))) return lines
  const inFront = { ...lines, attributed: false }
  return host.children.every((block) => isBare(block, inFront)) ? { ...inFront, keepsAttributes: true } : inFront
}

function areBare(host: { type: Node['type'], children: readonly Block[] }, crs: boolean): boolean {
  const lines = crLinesIn(host, crs)
  return host.children.every((block) => isBare(block, lines))
}

/** The blocks that the writer writes in the place of `node`, which has no form of its own, and the slot of them. */
function unwrapped(node: Block): { nodes: readonly Block[], step: string } | null {
  if (node.type === 'section') return { nodes: node.children, step: 'children' }
  return node.type === 'block_extension' && node.source === undefined ? { nodes: node.fallback, step: 'fallback' } : null
}

/** Whether `node` is an item, a description or a term that is left with no content. */
export function isEmptyBody(node: Node, crs: boolean): node is BodyHost {
  if (!isHost(node)) return false
  return node.type === 'definition_term' ? isBlank(node.children, crs) : areBare(node, crs)
}

/** Whether `node` is a footnote without content, whose marker alone reads back as text. */
export function isEmptyNote(node: Node, crs: boolean): boolean {
  return node.type === 'footnote' && areBare(node, crs)
}

/** The first `count` nodes of the list `nodes`, which stands in the slot `step` below a body. */
interface Lead<Nodes> {
  nodes: readonly Nodes[]
  step: string
  count: number
}

/** Blank inline nodes up to a line break, and the text behind them without the line breaks that open it. */
export interface BreakLead extends Lead<Inline> {
  /** Null where the content behind the nodes stays as it is. */
  text: TextNode | null
  /** Whether the nodes stand in small caps, whose loss names the breaks in them. */
  inCaps: boolean
}

export type BlankLead = Lead<Block> | BreakLead

/** Whether the blank inline `node` starts a line. */
function breaksLine(node: Node): boolean {
  if (node.type === 'text') return node.value.includes('\n')
  if (node.type === 'soft_break') return true
  return inner(node)?.nodes.some(breaksLine) ?? false
}

/** The inline content that the writer writes in the place of `node`, which has no form of its own, and the slot of it. */
function inner(node: Node): { nodes: readonly Inline[], step: string } | null {
  if (node.type === 'small_caps') return { nodes: node.children, step: 'children' }
  if (node.type !== 'inline_extension' || !isQualifiedExtension(node) || node.source !== undefined) return null
  return node.fallback === undefined ? { nodes: node.children, step: 'children' } : { nodes: node.fallback, step: 'fallback' }
}

/** Whether the inline `nodes` start with a text that starts with a word, as most do. */
function startsPlain([first]: readonly Inline[]): boolean {
  return first?.type === 'text' && first.value.charCodeAt(0) > 32
}

/** Where the first line with content starts: at the content, or at the CR in front of it, and the line in front of that node. */
interface Start {
  at: number
  line: Line
  /** Whether the node at `at` ends in a CR that content behind it keeps. */
  isCr: boolean
}

/** The first content of `nodes` behind `line`, and the CR that stands in front of it on its line. */
function contentStarts(nodes: readonly Inline[], line: Line, crs: boolean): { content: Start, cr: Start | null } {
  let cr: Start | null = null
  let at = 0
  for (; at < nodes.length; at++) {
    const node = nodes[at]!
    const behind = lineBehind(node, line, crs)
    if (behind === 'content') break
    if (behind !== 'cr') cr = null
    else if (line !== 'cr' || breaksLine(node)) cr = { at, line, isCr: true }
    line = behind
  }
  return { content: { at, line, isCr: false }, cr }
}

/** The leads up to the last line break in or in front of the node at `start`. */
function leadsUpTo(start: Start, nodes: readonly Inline[], step: string, inCaps: boolean, crs: boolean): BreakLead[] {
  const { at, line, isCr } = start
  const first = nodes[at]
  if (first === undefined) return []
  const held = inner(first)
  const below = held === null ? []
    : openingBreaks(held.nodes, `${step}/${at}/${held.step}`, { inCaps: first.type === 'small_caps', line, isCr }, crs)
  const opened = first.type === 'text' ? readText(first.value, line, crs).opened : 0
  const text = first.type === 'text' && opened > 0 ? { ...first, value: first.value.slice(opened) } : null
  let count = at
  if (below.length === 0 && text === null) while (count > 0 && !breaksLine(nodes[count - 1]!)) count--
  return count > 0 || text !== null ? [{ nodes, step, count, text, inCaps }, ...below] : below
}

/**
 * The leads of the inline `nodes` behind `line`: up to the last line break in front of the first content, also those in that
 * content. With `isCr` the content stands behind `nodes`, which end in a CR on its line.
 */
function openingBreaks(nodes: readonly Inline[], step: string, { inCaps, line, isCr }: Omit<Start, 'at'> & { inCaps: boolean },
  crs: boolean): BreakLead[] {
  const { content, cr } = contentStarts(nodes, line, crs)
  if (content.at === nodes.length && !isCr) return []
  const leads = leadsUpTo(content, nodes, step, inCaps, crs)
  // A break in the content itself ends the line of the CR.
  const isBroken = leads.length > 1 || leads.some((lead) => lead.step !== step || lead.text !== null)
  return cr === null || isBroken ? leads : leadsUpTo(cr, nodes, step, inCaps, crs)
}

/** Whether the inline `nodes` hold nothing but no-break spaces, blanks and line breaks. */
function isSpaces(nodes: readonly Inline[]): boolean {
  return nodes.every((node) => {
    if (node.type === 'text') return /^[\u00a0 \t\r\n]*$/.test(node.value)
    const held = inner(node)
    return node.type === 'non_breaking_space' || node.type === 'soft_break' || (held !== null && isSpaces(held.nodes))
  })
}

/**
 * The line breaks that open the heading or term `node` in front of its content: a marker alone on its line is text (C2-W-117).
 * No-break spaces alone are no content that a term could open with, as its line cannot end in them (C2-W-022, case CC-9342).
 */
function markerLeads(node: HeadingNode | DefinitionTermNode, crs: boolean): BlankLead[] {
  const { children } = node
  if (startsPlain(children) || isBlank(children, crs)) return []
  if (node.type === 'definition_term' && isSpaces(children)) return []
  return openingBreaks(children, 'children', { inCaps: false, line: 'blank', isCr: false }, crs)
}

/**
 * What stands before the first content of the item, description or footnote `node`: the bare blocks, also those in a section or an
 * extension that gives that content, and the line breaks that open it. Of a heading or term, the line breaks. None where the body is empty.
 */
export function blankLeads(node: Node, crs: boolean): BlankLead[] {
  if (node.type === 'heading' || node.type === 'definition_term') return markerLeads(node, crs)
  if (node.type !== 'list_item' && node.type !== 'definition_description' && node.type !== 'footnote') return []
  const lines = crLinesIn(node, crs)
  const leads: BlankLead[] = []
  let nodes: readonly Block[] = node.children
  let step = 'children'
  for (;;) {
    const count = nodes.findIndex((block) => !isBare(block, lines))
    const first = nodes[count]
    if (first === undefined) return []
    if (count > 0) leads.push({ nodes, step, count })
    const own = unwrapped(first)
    if (own === null) {
      if ((first.type !== 'paragraph' && first.type !== 'heading') || startsPlain(first.children)) return leads
      // A block of CRs alone stands in a footnote, where its last CR is its content.
      const taken = crs && !isBlank(first.children, crs)
      return [...leads, ...openingBreaks(first.children, `${step}/${count}/children`, { inCaps: false, line: 'blank', isCr: false }, taken)]
    }
    nodes = own.nodes
    step += `/${count}/${own.step}`
  }
}
