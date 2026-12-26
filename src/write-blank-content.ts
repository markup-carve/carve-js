// What the writer writes nothing for: blank content, the item, description or term that holds only such content (C2-W-057),
// and the blank blocks that open a body with content behind them (C2-W-117).
import {
  type Block, type DefinitionDescriptionNode, type DefinitionTermNode, isQualifiedExtension, type ListItemNode, type Node,
} from './ast.ts'
import { omittedPair } from './write-pairs.ts'

export type BodyHost = ListItemNode | DefinitionDescriptionNode | DefinitionTermNode

const LINE_BLANKS = /^[ \t\n]*$/u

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

/** The first `count` blocks of `nodes`, which stand in the slot `step` below a body. */
export interface BlankLead {
  nodes: readonly Block[]
  step: string
  count: number
}

/**
 * The bare blocks before the first content of the item or description `node`, also those in a section or an
 * extension that gives that content. None where the body is empty.
 */
export function blankLeads(node: Node): BlankLead[] {
  if (!isHost(node) || node.type === 'definition_term') return []
  const leads: BlankLead[] = []
  let nodes: readonly Block[] = node.children
  let step = 'children'
  for (;;) {
    const count = nodes.findIndex((block) => !isBare(block))
    const first = nodes[count]
    if (first === undefined) return []
    if (count > 0) leads.push({ nodes, step, count })
    const inner = unwrapped(first)
    if (inner === null) break
    nodes = inner.nodes
    step += `/${count}/${inner.step}`
  }
  return leads
}
