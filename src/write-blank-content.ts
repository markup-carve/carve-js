// What the writer writes nothing for: blank content, the item, description or term that holds only such content (C2-W-057),
// and the blank blocks and line breaks that open a body with content behind them (C2-W-117).
import {
  type Block, type DefinitionDescriptionNode, type DefinitionTermNode, type Inline, isQualifiedExtension, type ListItemNode, type Node,
  type TextNode,
} from './ast.ts'
import { omittedPair } from './write-pairs.ts'

export type BodyHost = ListItemNode | DefinitionDescriptionNode | DefinitionTermNode

const LINE_BLANKS = /^[ \t\n]*$/u
/** The line breaks that open a text, with the blanks in front of them. */
const OPENING_BREAKS = /^[ \t\n]*\n/u

function isHost(node: Node): node is BodyHost {
  return node.type === 'list_item' || node.type === 'definition_description' || node.type === 'definition_term'
}

/** Whether the inline `node` leaves its line empty. */
function isBlank(node: Node): boolean {
  if (node.type === 'text') return LINE_BLANKS.test(node.value)
  if (node.type === 'soft_break') return true
  if (node.type === 'small_caps') return node.children.every(isBlank)
  if (node.type === 'inline_extension') {
    return isQualifiedExtension(node) && node.source === undefined && (node.fallback ?? node.children).every(isBlank)
  }
  return omittedPair(node)
}

/** Whether the block `node` writes nothing. */
function isBare(node: Block): boolean {
  if (node.type === 'paragraph') return node.caption === undefined && node.children.every(isBlank)
  if (node.type === 'heading') return node.children.every(isBlank)
  if (node.type === 'list' || node.type === 'definition_list') return node.children.length === 0
  return unwrapped(node)?.nodes.every(isBare) ?? false
}

/** The blocks that the writer writes in the place of `node`, which has no form of its own, and the slot of them. */
function unwrapped(node: Block): { nodes: readonly Block[], step: string } | null {
  if (node.type === 'section') return { nodes: node.children, step: 'children' }
  return node.type === 'block_extension' && node.source === undefined ? { nodes: node.fallback, step: 'fallback' } : null
}

/** Whether `node` is an item, a description or a term that is left with no content. */
export function isEmptyBody(node: Node): node is BodyHost {
  if (!isHost(node)) return false
  return node.type === 'definition_term' ? node.children.every(isBlank) : node.children.every(isBare)
}

/** Whether `node` is a footnote without content, whose marker alone reads back as text. */
export function isEmptyNote(node: Node): boolean {
  return node.type === 'footnote' && node.children.every(isBare)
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

/** The leads of the inline `nodes`: up to the last line break in front of the first content, also those in that content. */
function openingBreaks(nodes: readonly Inline[], step: string, inCaps: boolean): BreakLead[] {
  const content = nodes.findIndex((node) => !isBlank(node))
  const first = nodes[content]
  if (first === undefined) return []
  const held = inner(first)
  const below = held === null ? [] : openingBreaks(held.nodes, `${step}/${content}/${held.step}`, first.type === 'small_caps')
  const text = first.type === 'text' && OPENING_BREAKS.test(first.value)
    ? { ...first, value: first.value.replace(OPENING_BREAKS, '') } : null
  let count = content
  if (below.length === 0 && text === null) while (count > 0 && !breaksLine(nodes[count - 1]!)) count--
  return count > 0 || text !== null ? [{ nodes, step, count, text, inCaps }, ...below] : below
}

/**
 * What stands before the first content of the item, description or footnote `node`: the bare blocks, also those in a section or an
 * extension that gives that content, and the line breaks that open it. None where the body is empty.
 */
export function blankLeads(node: Node): BlankLead[] {
  if (node.type !== 'list_item' && node.type !== 'definition_description' && node.type !== 'footnote') return []
  const leads: BlankLead[] = []
  let nodes: readonly Block[] = node.children
  let step = 'children'
  for (;;) {
    const count = nodes.findIndex((block) => !isBare(block))
    const first = nodes[count]
    if (first === undefined) return []
    if (count > 0) leads.push({ nodes, step, count })
    const own = unwrapped(first)
    if (own === null) {
      if ((first.type !== 'paragraph' && first.type !== 'heading') || startsPlain(first.children)) return leads
      return [...leads, ...openingBreaks(first.children, `${step}/${count}/children`, false)]
    }
    nodes = own.nodes
    step += `/${count}/${own.step}`
  }
}
