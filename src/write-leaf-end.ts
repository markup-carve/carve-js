// C2-W-020, C2-W-022: the end of the content of a text leaf. The line ending of the leaf ends its last line, so a break or
// an empty text there adds no line of its own.
import type { Node } from './ast.ts'
import { omittedPair, writesFallback } from './write-pairs.ts'
import { HARD_BREAK_END } from './write-tables.ts'
import { BARE_BREAKS, CLASS_BREAKS, HELD_BREAKS, IN_CELL, SPACE, TAB } from './write-inline-flags.ts'

const LINE_FEED = 10

/** Whether `node` is written as nothing or as a bare line ending at the end of a leaf. */
function writesNoText(node: Node): boolean {
  if (node.type === 'text') return node.value === ''
  return node.type === 'soft_break' || (node.type === 'small_caps' && node.children.every(writesNoText))
}

/** Whether a leaf of `nodes` has no content to write, as one with no children has none (C2-W-117). */
export function isEmptyLeaf(nodes: readonly Node[]): boolean {
  return nodes.every((node) => {
    if (node.type === 'small_caps') return isEmptyLeaf(node.children)
    if (node.type === 'inline_extension') return writesFallback(node) && isEmptyLeaf(node.fallback ?? node.children)
    return writesNoText(node) || omittedPair(node)
  })
}

/** Whether `nodes` hold a node that is left out for its content (C2-W-117), and nothing that is written. */
export function holdsOnlyLeftOut(nodes: readonly Node[]): boolean {
  return nodes.some((node) => node.type !== 'text' && node.type !== 'soft_break') && isEmptyLeaf(nodes)
}

/** The number of `nodes` before the soft breaks and the empty texts at their end. */
export function contentLength(nodes: readonly Node[]): number {
  let end = nodes.length
  for (let last = nodes[end - 1]; last !== undefined && writesNoText(last); last = nodes[end - 1]) end--
  return end
}

/** `nodes` without the soft breaks and the empty texts at both ends. */
export function withoutEndBreaks<T extends Node>(nodes: readonly T[]): readonly T[] {
  const start = nodes.findIndex((node) => !writesNoText(node))
  return start < 0 ? [] : nodes.slice(start, contentLength(nodes))
}

/** The hard break that ends the content of `nodes`, if one does. */
export function endingHardBreak(nodes: readonly Node[]): Node | undefined {
  const last = nodes[contentLength(nodes) - 1]
  return last?.type === 'hard_break' ? last : undefined
}

/** Whether a line comment stands in front of the node at `at`, which an empty text between them does not change. */
function followsLineComment(nodes: readonly Node[], at: number): boolean {
  let before = nodes[at - 1]
  for (let behind = at - 1; before?.type === 'text' && before.value === '';) before = nodes[--behind]
  return before?.type === 'comment' && before.form === 'line'
}

/** The flags of the node at `at`: the class of a div gives a hard break behind a line comment, which would take its backslash. */
export function breakFlags(nodes: readonly Node[], at: number, flags: number): number {
  const given = (flags & (CLASS_BREAKS | IN_CELL | HELD_BREAKS)) === CLASS_BREAKS && nodes[at]?.type === 'hard_break' &&
    followsLineComment(nodes, at)
  return given ? flags | BARE_BREAKS : flags
}

/** `out`, the source of `nodes`, without the line endings at its end. */
export function withoutLineEnds(nodes: readonly Node[], out: string, flags: number): string {
  let end = out.length
  while (out.charCodeAt(end - 1) === LINE_FEED) end--
  const content = out.slice(0, end)
  const last = contentLength(nodes) - 1
  if ((breakFlags(nodes, last, flags) & BARE_BREAKS) === 0 || endingHardBreak(nodes) === undefined) return content
  // A line comment would take the backslash into its value.
  if (followsLineComment(nodes, last)) return content
  // In a hard-break block the line ending alone is no break at the end of the content, so the backslash stays (C2-I-102).
  // A break that starts a line or follows a blank was written with its backslash already.
  const line = `${content}\n`
  const before = content.charCodeAt(end - 2)
  const spelled = line.endsWith(HARD_BREAK_END) && (end === 1 || before === LINE_FEED || before === SPACE || before === TAB)
  return spelled ? content : `${content}\\`
}
