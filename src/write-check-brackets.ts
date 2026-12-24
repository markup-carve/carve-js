// C2-W-125, case five, and C2-W-088: the backslashes of the brackets in the content of a bracketed node.
import { pushAll } from './arrays.ts'
import { childNodes, type Node, type TextNode } from './ast.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { type Closer, contentClosers, endsInBlankLabel } from './write-bracket-run.ts'
import type { Check } from './write-check-state.ts'
import { escapeAt, isEscaped } from './write-compare-values.ts'
import type { Writer } from './write-state.ts'
import { BRACKETED, BRACKET_CLOSE, BRACKET_OPEN, IMAGE_PREFIX } from './write-tables.ts'
import { leafBlocks, textsBelow } from './write-text-nodes.ts'

type Place = [TextNode, number]

/** The nodes whose tail behind the closer makes a node of a bracket of the content too. */
const REOPENED: ReadonlySet<Node['type']> = new Set(['link', 'span'])

/** A C2-W-125 bracket repair: its backslash gives no kind (C2-W-088), as that of a closer. */
export function escapeBracket(c: Check, text: TextNode, at: number): boolean {
  if (!escapeAt(c, text, at)) return false
  const place = c.escapes.at(-1)
  if (place === undefined) return false
  c.closers.add(place)
  const known = c.labelBrackets.get(text) ?? new Map<number, Place>()
  known.set(at, place)
  c.labelBrackets.set(text, known)
  return true
}

function bareClosers(c: Check, owner: Node, open: Place[]): Closer[] {
  return contentClosers(owner, (node, offset) => !isEscaped(c, node, offset), c.w.attributeShields, null, open)
}

/**
 * C2-W-125, case five: a bare `[` of the content of a bracketed node that no bare `]` of that content closes pairs
 * with the closer of the node, so the node reads on past its end. Each such `[` takes the backslash.
 */
export function escapeUnclosedBrackets(c: Check, owner: Node): boolean {
  if (!BRACKETED.has(owner.type)) return false
  const open: Place[] = []
  bareClosers(c, owner, open)
  const asked = open.filter(([text, at]) => !endsInBlankLabel(owner, text, at) && escapeBracket(c, text, at))
  if (asked.length === 0) return false
  if (REOPENED.has(owner.type) && !holdsCloser(owner)) for (const [text] of asked) c.takenOpeners.add(text)
  // What the node took from behind its end is read again once it closes in place, so nothing behind it asks this round.
  c.cut = true
  return true
}

/**
 * C2-W-088: a construct that the bare text opened on a bracket reports the kind `[`, so in its leaf block the blank
 * caret label at the end of each link takes its backslash too. It stays bare where its link holds another bare pair or
 * closer: only the reported openers take one there (CC-8869).
 */
export function escapeCaretLabels(c: Check, group: readonly Node[]): void {
  const reporting = new Set(c.takenOpeners)
  for (const [text, at] of c.constructs) if (opensOnBracket(text.value, at)) reporting.add(text)
  if (reporting.size === 0) return
  for (const leaf of leafBlocks(group)) {
    if (textsBelow(leaf).some((text) => reporting.has(text))) escapeLabelsBelow(c, leaf)
  }
}

/** Whether a `]` stands in the content of `owner`, with or without a backslash. */
function holdsCloser(owner: Node): boolean {
  return contentClosers(owner, () => true, false, null).length > 0
}

/** Whether `[` or the image opener `![` stands at `at`; the bracket can be that of the next node. */
function opensOnBracket(value: string, at: number): boolean {
  return value[at] === BRACKET_OPEN || (value[at] === IMAGE_PREFIX && (value[at + 1] ?? BRACKET_OPEN) === BRACKET_OPEN)
}

function escapeLabelsBelow(c: Check, leaf: Node): void {
  const pending = [leaf]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    pushAll(pending, childNodes(node))
    if (node.type !== 'link') continue
    const open: Place[] = []
    bareClosers(c, node, open)
    if (holdsCloser(node)) continue
    for (const [text, at] of open) if (endsInBlankLabel(node, text, at)) escapeBracket(c, text, at)
  }
}

/**
 * C2-I-118, C2-W-088: past the depth cap the reader opens nothing, and the parse names no bracket for what it lost.
 * Gives every bare `[` of each leaf block whose bare brackets nest that deep.
 */
export function pastCapBrackets(w: Pick<Writer, 'escapes'>, group: readonly Node[]): Place[] {
  const found: Place[] = []
  for (const leaf of leafBlocks(group)) {
    const nest = bareNest(w, textsBelow(leaf))
    if (nest.depth >= DEPTH_CAP) pushAll(found, nest.openers)
  }
  return found
}

/** The bare `[` of `texts` and how deep they nest. */
function bareNest(w: Pick<Writer, 'escapes'>, texts: readonly TextNode[]): { openers: Place[], depth: number } {
  const openers: Place[] = []
  let open = 0
  let depth = 0
  for (const text of texts) {
    const held = new Set(w.escapes.get(text))
    for (const { 0: mark, index } of text.value.matchAll(/[[\]]/g)) {
      if (held.has(index)) continue
      if (mark === BRACKET_CLOSE) open = Math.max(0, open - 1)
      else {
        openers.push([text, index])
        depth = Math.max(depth, ++open)
      }
    }
  }
  return { openers, depth }
}
