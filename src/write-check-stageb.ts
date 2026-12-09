// Ordered Stage B repairs for missing writer nodes.
import { childNodes, isBreak, type Node, type TextNode } from './ast.ts'
import { writeInlines } from './write-inline.ts'
import type { Check } from './write-check-state.ts'
import { changeForm, escapeAt, isEscaped } from './write-compare-values.ts'
import { classRunEnd, emptyMemo, readAttributeBlock } from './attributes.ts'
import { BRACED_MARKS, CLASS_KEY_REST } from './inline-tables.ts'
import { REPAIR_CASES } from './write-repair-tables.ts'
import { escapeUnclosedBrackets } from './write-check.ts'
import { escapeOpeningBrace, escapeSmartNeighbor, sigilBracket, readsOn, textAt } from './write-inline-compare.ts'
import {
  BRACKETED, CLOSING_MARKS, braceAtContentEnd, contentBraceBeforeStart, escapeAfter,
  escapeAttributeKey, escapeBefore, escapeBeforeExtension, escapeCloserBeforeBrace, escapeInContent,
  escapeKeyCaret, escapeLoneBracket, escapeLoneClosers, escapeNoteCaret, escapeOwnerBrackets,
  escapeTextNote, hasOtherForm, lastText,
} from './write-check-openers.ts'

/** Apply table case five where a reported construct or a prior repair exposes bracket content. */
export function repairBracketContent(c: Check, roots: readonly Node[]): void {
  if (!REPAIR_CASES.some((row) => row.name === 'closer_or_bracket_in_node')) return
  if (c.constructs.size === 0 && c.escapes.length === 0) return
  const pending = [...roots]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (BRACKETED.has(node.type)) {
      escapeLoneClosers(c, node)
      escapeUnclosedBrackets(c, node)
    }
    for (const child of childNodes(node)) pending.push(child)
  }
}

/**
 * C2-W-088 applies row five to the nodes the bulk escapes change: an opener escape from `since` on can free the
 * owner's closer it paired with, which then ends the owner early.
 */
export function repairExposedOwnerClosers(c: Check, roots: readonly Node[], since: number): void {
  const added = new Map<TextNode, Set<number>>()
  for (const [text, at] of c.escapes.slice(since)) {
    if (text.value[at] === '{') added.set(text, (added.get(text) ?? new Set<number>()).add(at))
  }
  if (added.size === 0) return
  const pending = [...roots]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const mark = CLOSING_MARKS.get(node.type)
    for (const child of childNodes(node)) {
      if (child.type !== 'text') pending.push(child)
      else if (mark !== undefined && mark !== ']') escapeFreedClosers(c, child, mark, added.get(child))
    }
  }
}

function escapeFreedClosers(c: Check, text: TextNode, mark: string, added: ReadonlySet<number> | undefined): void {
  if (added === undefined) return
  const before = new Set(ownerClosers(text, mark, (at) => isEscaped(c, text, at) && !added.has(at)))
  for (const at of ownerClosers(text, mark, (at) => isEscaped(c, text, at))) {
    if (!before.has(at) && escapeAt(c, text, at)) {
      const last = c.escapes.at(-1)
      if (last !== undefined) c.closers.add(last)
    }
  }
}

/** The bare `mark}` closers in `text` that no bare `{mark` opener before them takes. */
function ownerClosers(text: TextNode, mark: string, escaped: (at: number) => boolean): number[] {
  const value = text.value
  const closers: number[] = []
  let depth = 0
  for (let at = 0; at + 1 < value.length; at++) {
    if (value[at] === '{' && value[at + 1] === mark && !escaped(at)) {
      depth++
      at++
    } else if (value[at] === mark && value[at + 1] === '}' && !escaped(at)) {
      if (depth > 0) depth--
      else closers.push(at)
      at++
    }
  }
  return closers
}

/** Table case five: an inner node can expose the braced closer of its paired owner. */
export function repairNestedClosers(c: Check, roots: readonly Node[]): void {
  if (!REPAIR_CASES.some((row) => row.name === 'closer_or_bracket_in_node') || c.escapes.length === 0) return
  const pending: { node: Node, marks: readonly string[] }[] = roots.map((node) => ({ node, marks: [] }))
  for (let task = pending.pop(); task !== undefined; task = pending.pop()) {
    const { node, marks } = task
    if (node.type === 'text') {
      repairTextClosers(c, node, marks)
      continue
    }
    const mark = CLOSING_MARKS.get(node.type)
    const nested = mark !== undefined && !marks.includes(mark) ? [...marks, mark] : marks
    const children = childNodes(node)
    for (let at = children.length - 1; at >= 0; at--) {
      const child = children[at]
      if (child === undefined) continue
      pending.push({ node: child, marks: child.type === 'text' ? marks : nested })
    }
  }
}

/** Escape each inherited braced closer that text inside another node would end early. */
function repairTextClosers(c: Check, text: TextNode, marks: readonly string[]): void {
  for (const mark of marks) {
    for (let at = text.value.indexOf(`${mark}}`); at >= 0; at = text.value.indexOf(`${mark}}`, at + 1)) {
      if (escapeAt(c, text, at)) {
        const last = c.escapes.at(-1)
        if (last !== undefined) c.closers.add(last)
      }
    }
  }
}

/** Apply the first applicable C2-W-125 row to this missing node, without a trial parse. */
export function tableRepair(c: Check, es: readonly Node[], i: number): boolean {
  const node = es[i]
  if (node === undefined) return false
  if (c.respelled.has(node)) return false
  // C2-W-069 decides a paired node's alternate spelling without another trial parse.
  const alternate = (node.type === 'emphasis' || node.type === 'strong') && hasOtherForm(c, node)
  c.respelled.add(node)
  for (const row of REPAIR_CASES) if (tableRepairRow(row.name, c, es, i)) return true
  // An unheld construct can be escaped in the fallback and preserve the bare form.
  const parsedConstruct = c.parsed.slice(c.parsedAt).some((parsed) => parsed.type !== 'text' &&
    !isBreak(parsed) && parsed.type !== node.type)
  if (alternate && c.constructs.size === 0 && !parsedConstruct && !repairedBracketBelow(c, node)) {
    changeForm(c, node)
    return true
  }
  // Row one across the lines of the leaf block, where no row placed a backslash on this line.
  return escapeBareBraceBeforeNode(c, es, i, true)
}

/** A bracket repair inside a pair may restore its bare spelling before a form change is needed. */
export function repairedBracketBelow(c: Check, root: Node): boolean {
  const brackets = new Set(c.escapes.filter(([text, at]) => text.value[at] === '[').map(([text]) => text))
  if (brackets.size === 0) return false
  const pending = [...childNodes(root)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text' && brackets.has(node)) return true
    pending.push(...childNodes(node))
  }
  return false
}

/** The generated row names select the existing escape-placement primitives. */
type RepairPlacement = (c: Check, es: readonly Node[], i: number) => boolean
type RepairRowName = (typeof REPAIR_CASES)[number]['name']

const TABLE_REPAIR_PLACEMENTS: Record<RepairRowName, RepairPlacement> = {
  bare_brace_before_node: (c, es, i) => {
    const node = es[i]
    return escapeBareBraceBeforeNode(c, es, i, true) || escapeBraceBeforeOwnAttribute(c, es, i) ||
      escapeBraceAtContentTail(c, es, i) || node !== undefined && escapeNestedOpeningBrace(c, node) ||
      node !== undefined && escapeLastContentBrace(c, node) ||
      braceAtContentEnd(c, es, i, { step: 0, escapes: [] }) ||
      contentBraceBeforeStart(c, es, i, { step: 0, escapes: [] })
  },
  smart_quote_right_neighbor: (c, es, i) => {
    const node = es[i]
    return node?.type === 'smart_punctuation' &&
      (node.kind === 'right_single_quote' || node.kind === 'right_double_quote') && escapeAfter(c, es, i)
  },
  sigil_before_footnote_reference: (c, es, i) => es[i]?.type === 'footnote_ref' && escapeBefore(c, es, i),
  dash_followed_by_text_hyphen: (c, es, i) => {
    const node = es[i]
    const next = textAt(es, i + 1)
    return node?.type === 'smart_punctuation' && /^-+$/u.test(node.source) &&
      next?.value.startsWith('-') === true && escapeAfter(c, es, i)
  },
  closer_or_bracket_in_node: (c, es, i) => {
    const node = es[i]
    return node !== undefined && (escapeBeforeExtension(c, es, i) || escapeCloserBeforeBrace(c, es, i) || escapeUnclosedBrackets(c, node) ||
      escapeOwnerBrackets(c, es, i) || escapeInContent(c, node) || escapeLoneBracket(c, es, i) || escapeKeyCaret(c, node) ||
      escapeOwnerCloserInside(c, node))
  },
  text_lengthens_node: (c, es, i) => {
    const type = es[i]?.type
    return type !== undefined && LENGTHENABLE_NODES.has(type) && escapeAfter(c, es, i)
  },
  smart_quote_before_sigil: (c, es, i) => {
    const node = es[i]
    const next = textAt(es, i + 1)
    if (node?.type !== 'smart_punctuation' || next === null ||
      ![...c.constructs].some(([text, at]) => text === next && at === 0)) return false
    return (sigilBracket(c, next) > 0 || next.value.startsWith('!=')) && escapeSmartNeighbor(c, next, true)
  },
  early_footnote_closer: (c, es, i) => {
    const node = es[i]
    return escapeTextNote(c, es, i) || node !== undefined && escapeNoteCaret(c, node)
  },
  attribute_key_in_braced_node: (c, es, i) => escapeAttributeKey(c, es, i),
}

/** Look through a missing node for the brace that swallowed one of its nested closers. */
function escapeNestedOpeningBrace(c: Check, root: Node): boolean {
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (CLOSING_MARKS.has(node.type) && escapeOpeningBrace(c, node)) return true
    const children = childNodes(node)
    for (let at = children.length - 1; at >= 0; at--) {
      const child = children[at]
      if (child !== undefined) pending.push(child)
    }
  }
  return false
}

const LENGTHENABLE_NODES: ReadonlySet<Node['type']> = new Set([
  'code', 'literal_inline', 'math', 'raw_inline', 'mention', 'tag', 'link', 'image', 'autolink', 'inline_footnote',
])

function tableRepairRow(name: RepairRowName, c: Check, es: readonly Node[], i: number): boolean {
  return TABLE_REPAIR_PLACEMENTS[name](c, es, i)
}

/** Case one wins over the attribute-key repair when a content brace makes that key valid. */
function escapeBraceBeforeOwnAttribute(c: Check, es: readonly Node[], i: number): boolean {
  const node = es[i]
  if (node === undefined) return false
  const first = childNodes(node)[0]
  if (first?.type !== 'text') return false
  const equals = classRunEnd(first.value, 0, first.value.length, CLASS_KEY_REST)
  if (first.value[equals] !== '=' || first.value[equals + 1] !== '{') return false
  const text = writeInlines(c.w, es.slice(i), c.flags)
  if (text[0] !== '{' || readAttributeBlock(text, 0, text.length, emptyMemo(), null) < 0) return false
  return escapeAt(c, first, equals + 1)
}

/** A brace at the end of a braced node's content can read on into its following attribute closer. */
function escapeBraceAtContentTail(c: Check, es: readonly Node[], i: number): boolean {
  const node = es[i]
  const after = es[i + 1]
  if (node === undefined || !CLOSING_MARKS.has(node.type) || after?.type !== 'text' || !after.value.startsWith('}')) return false
  const text = lastText(node)
  if (text === null) return false
  const brace = text.value.lastIndexOf('{')
  return brace >= 0 && text.value.slice(brace + 1).includes('=') && escapeAt(c, text, brace)
}

/** C2-W-088 rescue rounds: a bare closer of the enclosing pair inside a missing node ends that pair early. */
function escapeOwnerCloserInside(c: Check, root: Node): boolean {
  const mark = c.owner === null ? undefined : CLOSING_MARKS.get(c.owner.type)
  if (mark === undefined || mark === ']' || root === c.owner) return false
  for (const text of textsIn([root])) {
    for (let at = text.value.indexOf(mark); at >= 0; at = text.value.indexOf(mark, at + 1)) if (escapeAt(c, text, at)) return bareRow(c)
  }
  return false
}

/** Row one: the last bare brace inside a missing pair's content reads on past its closer. */
function escapeLastContentBrace(c: Check, root: Node): boolean {
  if (!CLOSING_MARKS.has(root.type)) return false
  for (const text of textsIn(childNodes(root)).reverse()) {
    for (let at = text.value.lastIndexOf('{'); at >= 0; at = at > 0 ? text.value.lastIndexOf('{', at - 1) : -1) {
      if ((c.rescueRound || braceOpens(text.value, at)) && escapeAt(c, text, at)) return bareRow(c)
    }
  }
  return false
}

/** Records the escape just placed when a row places it in the bare round. */
function bareRow(c: Check): true {
  const last = c.escapes.at(-1)
  if (!c.rescueRound && last !== undefined) c.bareRows.add(last)
  return true
}

/** A brace that starts a braced opener or an attribute block, so it can read on past the closer behind it. */
function braceOpens(value: string, at: number): boolean {
  const next = value[at + 1]
  return next !== undefined && (BRACED_MARKS.includes(next) || /^[.#][^\s{}]|^[A-Za-z_][\w:.-]*=/u.test(value.slice(at + 1)))
}

/** The text nodes below `roots`, in document order. */
function textsIn(roots: readonly Node[]): TextNode[] {
  const texts: TextNode[] = []
  const pending = [...roots].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text') texts.push(node)
    else pending.push(...[...childNodes(node)].reverse())
  }
  return texts
}

/** A brace in preceding text can swallow the opener of the missing tree node. */
function escapeBareBraceBeforeNode(c: Check, es: readonly Node[], i: number, acrossBreaks = false): boolean {
  const node = es[i]
  if (node === undefined || node.type === 'text') return false
  // A rescue round looks at the parse of this node only and also reaches a node that reads on.
  const parsed = c.rescueRound ? c.parsed.slice(c.parsedAt, c.parsedAt + 1) : c.parsed
  const after = textAt(es, i + 1)
  if (!c.rescueRound && after !== null && after.value[0] !== '}' && readsOn(node, after)) return false
  if (!parsed.every((node) => node.type === 'text' || acrossBreaks && isBreak(node))) return escapeGluedBrace(c, es, i)
  for (let at = i - 1; at >= 0; at--) {
    const node = es[at]
    if (node?.type !== 'text') break
    const brace = node.value.lastIndexOf('{')
    if (brace >= 0) return escapeAt(c, node, brace)
  }
  return false
}

/** A brace glued to another brace before the node reads on into it whatever the rest of the parse holds. */
function escapeGluedBrace(c: Check, es: readonly Node[], i: number): boolean {
  const before = textAt(es, i - 1)
  return before !== null && before.value.endsWith('{{') && escapeAt(c, before, before.value.length - 1)
}
