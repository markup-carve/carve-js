// C2-B-133: `%%` behind whitespace opens a line comment, which can take the closer of the node that holds it.
import { pushAll, pushReversed } from './arrays.ts'
import { forEachSlot, isQualifiedExtension, type Node, type TextNode } from './ast.ts'
import { escaped } from './pair-marks.ts'
import { isBoundarySpace } from './unicode.ts'
import { writesFallback } from './write-pairs.ts'
import type { Writer } from './write-state.ts'
import { LINE_COMMENT } from './write-tables.ts'

/** What stands in front of a node in its list. In a comment, everything up to the next hard break is no text. */
type Before = 'blank' | 'comment' | 'other'

/** What a cell writes as a space, and the no-break space, whose source ends in one. */
const BLANKS: ReadonlySet<Node['type']> = new Set(['soft_break', 'hard_break', 'non_breaking_space'])

/** The content that `node` writes with no mark in front of it, else null. */
function unmarkedContent(node: Node): readonly Node[] | null {
  if (node.type === 'small_caps') return node.children
  if (node.type === 'ruby') return node.pairs[0]?.base ?? null
  if (node.type !== 'inline_extension' || !isQualifiedExtension(node) || !writesFallback(node)) return null
  return node.fallback ?? node.children
}

/** The lists below `node` that stand behind a mark. */
function markedLists(node: Node, unmarked: readonly Node[] | null): (readonly Node[])[] {
  if (node.type === 'ruby') return node.pairs.flatMap(({ base, annotation }) => base === unmarked ? [annotation] : [base, annotation])
  const lists: (readonly Node[])[] = []
  forEachSlot(node, (nodes) => { if (nodes !== unmarked) lists.push(nodes) })
  return lists
}

function behind(w: Pick<Writer, 'lost'>, node: Node | null, before: Before): Before {
  if (node === null) return before === 'comment' ? before : 'other'
  if (node.type === 'comment' && node.form === 'line') return 'comment'
  if (node.type === 'hard_break' && !w.lost.has(node)) return 'other'
  if (before === 'comment') return before
  if (node.type === 'soft_break' && !w.lost.has(node)) return 'other'
  if (BLANKS.has(node.type)) return 'blank'
  if (node.type !== 'text') return 'other'
  if (node.value === '') return before
  return isBoundarySpace(node.value.charCodeAt(node.value.length - 1)) ? 'blank' : 'other'
}

/** The nodes of `list` in written order, with the content in place of each form that has no mark in front of it. */
function* writtenOrder(list: readonly Node[], lists: (readonly Node[])[]): Generator<Node | null> {
  const pending: (Node | null)[] = [...list].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const content = node === null ? null : unmarkedContent(node)
    if (node !== null) pushAll(lists, markedLists(node, content))
    if (content === null) {
      yield node
      continue
    }
    // Null stands for the parenthesis behind the base of a ruby.
    if (node?.type === 'ruby') pending.push(null)
    pushReversed(pending, content)
  }
}

/** The texts below `group` that start behind a blank of another node, such as the space of a lost break (C2-W-067). */
function textsBehindBlanks(w: Pick<Writer, 'lost'>, group: readonly Node[]): Set<TextNode> {
  const found = new Set<TextNode>()
  const lists = [group]
  for (let list = lists.pop(); list !== undefined; list = lists.pop()) {
    let before: Before = 'other'
    for (const node of writtenOrder(list, lists)) {
      if (before === 'blank' && node?.type === 'text') found.add(node)
      before = behind(w, node, before)
    }
  }
  return found
}

/** The places in the texts of `nodes`, all nodes below `group`, whose percent signs open a line comment where they stand bare. */
export function commentOpeners(w: Pick<Writer, 'lost'>, group: readonly Node[], nodes: readonly Node[]): [TextNode, number][] {
  const texts = nodes.filter((node): node is TextNode => node.type === 'text' && node.value.includes(LINE_COMMENT))
  const behindBlanks = texts.some(({ value }) => value.startsWith(LINE_COMMENT)) ? textsBehindBlanks(w, group) : null
  return texts.flatMap((node) => {
    const { value } = node
    const places: [TextNode, number][] = []
    for (let at = value.indexOf(LINE_COMMENT); at >= 0; at = value.indexOf(LINE_COMMENT, at + LINE_COMMENT.length)) {
      const opens = at === 0 ? behindBlanks?.has(node) === true
        : isBoundarySpace(value.charCodeAt(at - 1)) && !escaped(value, at)
      if (opens) places.push([node, at])
    }
    return places
  })
}
