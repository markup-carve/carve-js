// Ordered Stage B repairs for missing writer nodes.
import { pushAll, pushReversed } from './arrays.ts'
import {
  ATTRIBUTE_START, ATTR_EQUALS, BRACKET_CLOSE, BRACKET_OPEN, CLOSE_BRACE, DASH_MARK, DASH_START, MARK, NAME_TAIL,
  NOT_EQUAL, ONLY_HYPHENS, OPEN_BRACE,
} from './write-tables.ts'
import { childNodes, isBreak, type Node, type TextNode } from './ast.ts'
import { writerEqual } from './write-plan-readback.ts'
import { plainNameEnd } from './inline-atoms.ts'
import { IN_EMPHASIS, IN_STRONG, writeInlines } from './write-inline.ts'
import { isAttributeLine } from './lines.ts'
import { createCheck, type Check } from './write-check-state.ts'
import { addProbeEscape, isolatedProbeWriter } from './write-probes.ts'
import { parseChunk } from './write-readback.ts'
import { changeForm, escapeAt, isEscaped } from './write-compare-values.ts'
import { isLeafBlock } from './write-block-openers.ts'
import { plainOnLines } from './write-check-lines.ts'
import { isDash, joinedRunEnd, settledRun } from './write-sign-runs.ts'
import { interruptsParagraph } from './write-check-forest.ts'
import { lastText, textsBelow } from './write-text-nodes.ts'
import { classRunEnd, emptyMemo, readAttributeBlock } from './attributes.ts'
import { BRACED_MARKS, CLASS_KEY_REST } from './inline-tables.ts'
import { attributeTextAround, keepsLabelBare, nameReadsOnPastDash } from './write-check-literal-brace.ts'
import { REPAIR_CASES } from './write-repair-tables.ts'
import { compareInlines, nodeBreaks } from './write-check.ts'
import { escapeUnclosedBrackets } from './write-check-brackets.ts'
import { type Cursor, isPaired, escapeOpeningBrace, escapeSmartNeighbor, sigilBracket, readsOn, textAt } from './write-inline-compare.ts'
import {
  BRACKETED, CLOSING_MARKS, braceAtContentEnd, escapeLineStart, contentBraceBeforeStart, escapeAfter,
  escapeAttributeKey, escapeBefore, escapeBeforeExtension, escapeCloserBeforeBrace, escapeInContent,
  escapeKeyCaret, escapeLoneBracket, escapeLoneClosers, escapeNoteCaret, escapeOwnerBrackets,
  escapeTextNote, hasOtherForm, joinedValue, leadingTexts,
} from './write-check-openers.ts'
import { ATTRIBUTE_SHIELDS } from './write-switches.ts'

/** A fallback can detach an attribute and expose another unpaired closer. */
export function repairLoneClosers(c: Check, roots: readonly Node[]): void {
  const pending = [...roots]
  for (const node of pending) {
    if (BRACKETED.has(node.type)) escapeLoneClosers(c, node)
    for (const child of childNodes(node)) pending.push(child)
  }
}

/** Apply table case five where a reported construct or a prior repair exposes bracket content. */
export function repairBracketContent(c: Check, roots: readonly Node[]): void {
  if (!REPAIR_CASES.some((row) => row.name === 'closer_or_bracket_in_node')) return
  const flattened = c.constructs.size === 0 && c.escapes.length === 0
  if (flattened) {
    if (c.w.lostContent.size === 0) return
    c.w.switches.note(ATTRIBUTE_SHIELDS)
    if (!c.w.switches.attributeShields) return
  }
  const pending = [...roots]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (BRACKETED.has(node.type) && (!flattened || flattenedBracket(c, node))) {
      escapeLoneClosers(c, node)
      escapeUnclosedBrackets(c, node)
    }
    for (const child of childNodes(node)) pending.push(child)
  }
}

function flattenedBracket(c: Check, label: Node): boolean {
  const pending = [...childNodes(label)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text') {
      if (c.w.lostContent.has(node) && (node.value.includes(BRACKET_OPEN) || node.value.includes(BRACKET_CLOSE))) return true
    } else if (!BRACKETED.has(node.type)) {
      for (const child of childNodes(node)) pending.push(child)
    }
  }
  return false
}

/**
 * C2-W-088 applies row five to the nodes the bulk escapes change: an opener escape from `since` on can free the
 * owner's closer it paired with, which then ends the owner early.
 */
export function repairExposedOwnerClosers(c: Check, roots: readonly Node[], since: number): void {
  const added = new Map<TextNode, Set<number>>()
  for (const [text, at] of c.escapes.slice(since)) {
    if (text.value[at] === OPEN_BRACE) added.set(text, (added.get(text) ?? new Set<number>()).add(at))
  }
  if (added.size === 0) return
  const pending = [...roots]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const mark = CLOSING_MARKS.get(node.type)
    for (const child of childNodes(node)) {
      if (child.type !== 'text') pending.push(child)
      else if (mark !== undefined && mark !== BRACKET_CLOSE) escapeFreedClosers(c, child, mark, added.get(child))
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
    if (value[at] === OPEN_BRACE && value[at + 1] === mark && !escaped(at)) {
      depth++
      at++
    } else if (value[at] === mark && value[at + 1] === CLOSE_BRACE && !escaped(at)) {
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

/** An extra reference can consume the text brackets inside a missing note before row five sees them. */
function reportedLabel(c: Check, node: Node): boolean {
  if (node.type !== 'inline_footnote') return false
  const prefix = c.parsed[c.parsedAt]
  const label = c.parsed[c.parsedAt + 1]
  if (prefix?.type !== 'text' || label?.type !== 'link' || label.key === undefined) return false
  const first = node.children[0]
  if (first?.type !== 'text') return false
  const at = first.value.indexOf(BRACKET_OPEN)
  if (at < 0 || !prefix.value.endsWith('^[' + first.value.slice(0, at))) return false
  if (!escapeAt(c, first, at)) return false
  const opener = c.escapes.at(-1)
  if (opener !== undefined) c.constructs.add(opener)
  return true
}

/** Apply the first applicable C2-W-125 row to this missing node, without a trial parse. */
export function tableRepair(c: Check, es: readonly Node[], i: number): boolean {
  const node = es[i]
  if (node === undefined) return false
  if (c.respelled.has(node)) return false
  // C2-W-069 decides a paired node's alternate spelling without another trial parse.
  const alternate = (node.type === 'emphasis' || node.type === 'strong') && hasOtherForm(c, node)
  c.respelled.add(node)
  if (settledRun(c, es, i)) return false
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
  const brackets = new Set(c.escapes.filter(([text, at]) => text.value[at] === BRACKET_OPEN).map(([text]) => text))
  if (brackets.size === 0) return false
  const pending = [...childNodes(root)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text' && brackets.has(node)) return true
    pushAll(pending, childNodes(node))
  }
  return false
}

/** C2-W-125: an escape at a line start inside a pair repairs that pair before a form change is needed. */
export function repairedLineBelow(c: Check, root: Node): boolean {
  const lines = c.escapes.filter(([text, at]) => c.lineEscapes.get(text)?.has(at)).map(([text]) => text)
  if (lines.length === 0) return false
  const texts = new Set<Node>(textsBelow(root))
  return lines.some(text => texts.has(text))
}

/** The generated row names select the existing escape-placement primitives. */
type RepairPlacement = (c: Check, es: readonly Node[], i: number) => boolean
type RepairRowName = (typeof REPAIR_CASES)[number]['name']

const TABLE_REPAIR_PLACEMENTS: Record<RepairRowName, RepairPlacement> = {
  bare_brace_before_node: (c, es, i) => {
    const node = es[i]
    return escapeBareBraceBeforeNode(c, es, i, true) || escapeBraceBeforeOwnAttribute(c, es, i) ||
      escapeBraceAtContentTail(c, es, i) || node !== undefined && escapeNestedOpeningBrace(c, node) ||
      node !== undefined && !keepsLabelBare(node) && (escapeLastContentBrace(c, node) ||
        braceAtContentEnd(c, es, i, { step: 0, escapes: [] }) ||
        contentBraceBeforeStart(c, es, i, { step: 0, escapes: [] }))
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
    return node?.type === 'smart_punctuation' && ONLY_HYPHENS.test(node.source) &&
      next?.value.startsWith(DASH_MARK) === true && escapeAfter(c, es, i)
  },
  closer_or_bracket_in_node: (c, es, i) => {
    const node = es[i]
    return node !== undefined && (escapeBeforeExtension(c, es, i) || escapeCloserBeforeBrace(c, es, i) ||
      reportedLabel(c, node) || escapeUnclosedBrackets(c, node) ||
      escapeOwnerBrackets(c, es, i) || escapeInContent(c, node) || escapeLoneBracket(c, es, i) || escapeKeyCaret(c, node) ||
      escapeOwnerCloserInside(c, node))
  },
  text_lengthens_node: (c, es, i) => {
    const node = es[i]
    if (node === undefined) return false
    const end = joinedRunEnd(c, es, i)
    if (end !== null) return escapeAfter(c, es, end)
    if (loneMarkBehindName(c, es, i)) return false
    return LENGTHENABLE_NODES.has(node.type) ? escapeAfter(c, es, i) : escapeNameCloser(c, node)
  },
  smart_quote_before_sigil: (c, es, i) => {
    const node = es[i]
    const next = textAt(es, i + 1)
    if (node?.type !== 'smart_punctuation' || next === null ||
      ![...c.constructs].some(([text, at]) => text === next && at === 0)) return false
    return (sigilBracket(c, next) > 0 || next.value.startsWith(NOT_EQUAL)) && escapeSmartNeighbor(c, next, true)
  },
  early_footnote_closer: (c, es, i) => {
    const node = es[i]
    return escapeTextNote(c, es, i) || node !== undefined && escapeNoteCaret(c, node)
  },
  attribute_key_in_braced_node: (c, es, i) => escapeAttributeKey(c, es, i),
}

/**
 * C2-W-125, case six: whether the text behind the mention or tag `es[i]` starts with a `*` or `/`, which makes no name
 * longer and opens nothing behind it (C2-I-047). Inside a pair of that mark it could close the pair and keeps its backslash.
 */
function loneMarkBehindName(c: Check, es: readonly Node[], i: number): boolean {
  const type = es[i]?.type
  if (type !== 'mention' && type !== 'tag') return false
  const mark = textAt(es, i + 1)?.value[0]
  if (mark === MARK.emphasis) return (c.flags & IN_EMPHASIS) === 0
  return mark === MARK.strong && (c.flags & IN_STRONG) === 0
}

/** C2-W-125, case six. A name can absorb the closer, hiding the whole span from comparison. */
function escapeNameCloser(c: Check, node: Node): boolean {
  const mark = CLOSING_MARKS.get(node.type)
  if (mark === undefined) return false
  const children = childNodes(node)
  const name = children.at(-2)
  const tail = children.at(-1)
  if (tail?.type !== 'text' || (name?.type !== 'tag' && name?.type !== 'mention') || name.attrs !== undefined) return false
  // C2-W-099 already breaks a text hyphen run at its second hyphen.
  if (!NAME_TAIL.test(tail.value) || tail.value.includes(DASH_START)) return false
  const bare = (name.type === 'tag' ? name.name : name.target) + tail.value + mark
  return plainNameEnd(bare, 0) === bare.length && escapeAt(c, tail, tail.value.length - 1)
}

function dashRun(nodes: readonly Node[], start: number): { end: number, width: number } {
  let end = start
  let width = 0
  for (let node = nodes[end]; isDash(node) && node.attrs === undefined; node = nodes[++end]) {
    width += node.source.length
  }
  return { end, width }
}

/** A lone dash has its own adjacent-text repair. A longer run can leave the pair short of content. */
function dashRunEndsEarly(expected: number, parsed: number): boolean {
  return expected > 1 && parsed <= expected
}

/** C2-W-125, case four. Compare hyphen counts because regrouping can add or remove dash nodes. */
export function repairDashBoundary(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor, owner: Node): boolean {
  const expected = es[at.i]
  const actual = as[at.j]
  if (!isDash(expected) || !isDash(actual)) return false
  if (isDash(es[at.i - 1]) && isDash(as[at.j - 1])) return false
  const tree = dashRun(es, at.i)
  const tail = textAt(es, tree.end)
  if (tail === null || !tail.value.startsWith(DASH_MARK)) return false
  const parsed = dashRun(as, at.j)
  if (parsed.width !== tree.width + 1 || !escapeAt(c, tail, 0)) return false

  const endsEarly = dashRunEndsEarly(tree.end - at.i, parsed.end - at.j)
  if (endsEarly && parsed.end === as.length && isPaired(owner) && hasOtherForm(c, owner)) changeForm(c, owner)
  at.j = parsed.end
  // Resume at the first unconsumed character, even when the dash counts differ.
  at.i = tail.value.length === 1 ? tree.end + 1 : tree.end
  at.vi = at.i === tree.end ? 1 : 0
  return true
}

/** Look through a missing node for the brace that swallowed one of its nested closers. */
function escapeNestedOpeningBrace(c: Check, root: Node): boolean {
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (keepsLabelBare(node)) continue
    if (CLOSING_MARKS.has(node.type) && escapeOpeningBrace(c, node)) return true
    const children = childNodes(node)
    for (let at = children.length - 1; at >= 0; at--) {
      const child = children[at]
      if (child !== undefined) pending.push(child)
    }
  }
  return false
}

// C2-I-115, C2-I-117. A run of four bars is text already, so a longer tail decides nothing more.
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
  if (first.value[equals] !== ATTR_EQUALS || first.value[equals + 1] !== OPEN_BRACE) return false
  const text = writeInlines(c.w, es.slice(i), c.flags)
  if (text[0] !== OPEN_BRACE || readAttributeBlock(text, 0, text.length, emptyMemo(), null) < 0) return false
  return escapeAt(c, first, equals + 1)
}

/** A brace at the end of a braced node's content can read on into its following attribute closer. */
function escapeBraceAtContentTail(c: Check, es: readonly Node[], i: number): boolean {
  const node = es[i]
  const after = es[i + 1]
  if (node === undefined || !CLOSING_MARKS.has(node.type) || after?.type !== 'text' || !after.value.startsWith(CLOSE_BRACE)) return false
  const text = lastText(node)
  if (text === null) return false
  const brace = text.value.lastIndexOf(OPEN_BRACE)
  return brace >= 0 && text.value.slice(brace + 1).includes(ATTR_EQUALS) && escapeAt(c, text, brace)
}

/** C2-W-088 rescue rounds: a bare closer of the enclosing pair inside a missing node ends that pair early. */
function escapeOwnerCloserInside(c: Check, root: Node): boolean {
  const mark = c.owner === null ? undefined : CLOSING_MARKS.get(c.owner.type)
  if (mark === undefined || mark === BRACKET_CLOSE || root === c.owner) return false
  for (const text of textsIn([root])) {
    for (let at = text.value.indexOf(mark); at >= 0; at = text.value.indexOf(mark, at + 1)) if (escapeAt(c, text, at)) return bareRow(c)
  }
  return false
}

/** Row one: the last bare brace inside a missing pair's content reads on past its closer. */
function escapeLastContentBrace(c: Check, root: Node): boolean {
  if (!CLOSING_MARKS.has(root.type)) return false
  for (const text of textsIn(childNodes(root)).reverse()) {
    for (let at = text.value.lastIndexOf(OPEN_BRACE); at >= 0; at = at > 0 ? text.value.lastIndexOf(OPEN_BRACE, at - 1) : -1) {
      if ((c.rescueRound || braceOpens(text.value, at)) && escapeAt(c, text, at)) {
        const last = c.escapes.at(-1)
        if (last !== undefined) c.contentBraces.set(last, root)
        return bareRow(c)
      }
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
  return next !== undefined && (BRACED_MARKS.includes(next) || ATTRIBUTE_START.test(value.slice(at + 1)))
}

/** The text nodes below `roots`, in document order. */
function textsIn(roots: readonly Node[]): TextNode[] {
  const texts: TextNode[] = []
  const pending = [...roots].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text') texts.push(node)
    else pushReversed(pending, childNodes(node))
  }
  return texts
}

/** A brace in preceding text can swallow the opener of the missing tree node. */
function escapeBareBraceBeforeNode(c: Check, es: readonly Node[], i: number, acrossBreaks = false): boolean {
  const node = es[i]
  if (node === undefined || node.type === 'text') return false
  // A rescue round looks at the parse of this node only and also reaches a node that reads on.
  const after = textAt(es, i + 1)
  if (!c.rescueRound && after !== null && after.value[0] !== CLOSE_BRACE && readsOn(node, after)) return false
  // The text that joins the sign keeps it from forming, not the brace.
  if (!c.rescueRound && joinedRunEnd(c, es, i) !== null) return false
  const block = nameReadsOnPastDash(es, i) ? null : attributeTextAround(c)
  if (block !== null) return block.repaired ||= escapeNearestBrace(c, es, i)
  const plain = c.rescueRound
    ? c.parsed.slice(c.parsedAt, c.parsedAt + 1).every((node) => node.type === 'text' || acrossBreaks && isBreak(node))
    : plainOnLines(c, es, i, acrossBreaks, (node) => nodeBreaks(c, node))
  if (!plain) return escapeGluedBrace(c, es, i)
  return escapeNearestBrace(c, es, i)
}

/** Row one: the nearest brace before `es[i]` on its line. */
function escapeNearestBrace(c: Check, es: readonly Node[], i: number): boolean {
  let crossed = false
  for (let at = i - 1; at >= 0; at--) {
    const node = es[at]
    if (node === undefined || isBreak(node)) break
    if (node.type !== 'text') {
      crossed = true
      continue
    }
    const brace = node.value.lastIndexOf(OPEN_BRACE)
    if (brace < 0) continue
    // Past another node, only a brace this round already escaped reads on into both: one overlapping stretch.
    // One with a backslash from an earlier round read on into nothing.
    return crossed ? c.marks.get(node)?.get(brace) === true : escapeAt(c, node, brace)
  }
  return false
}

/** A brace glued to another brace before the node reads on into it whatever the rest of the parse holds. */
function escapeGluedBrace(c: Check, es: readonly Node[], i: number): boolean {
  const before = textAt(es, i - 1)
  return before !== null && before.value.endsWith(OPEN_BRACE.repeat(2)) && escapeAt(c, before, before.value.length - 1)
}

/**
 * C2-W-088, C2-W-125: the line at the start of `nodes`, a line of paragraph `owner`, opened the block `opened` in the
 * bare parse, so the comparison does not read its content. The repair rows apply to its nodes as they read behind the
 * line escape `opener` places: the line is written with it and parsed alone, and its repairs join the bulk candidate.
 * Its constructs are reported only where `opened` holds the line as inline content, which the bare parse then holds.
 */
export function repairOpenedLine(c: Check, nodes: readonly Node[], owner: Node, opened: Node | null,
  opener: Check = c): void {
  if (!c.stageB || c.rescueRound || owner.type !== 'paragraph') return
  const line = lineNodes(nodes)
  const leaf = opened === null ? null : lineLeaf(opened)
  // Plain text on both sides: the leaf already read the line's content as the tree holds it.
  if (leaf !== null && [...line, ...lineNodes(childNodes(leaf))].every((node) => node.type === 'text')) return
  const texts = line.filter((node): node is TextNode => node.type === 'text')
  const probeWriter = isolatedProbeWriter(c.w)
  // The probe's escapes stay out of the writer's own.
  probeWriter.escapes = new Map(c.w.escapes)
  const escaped = texts.filter((text) => {
    const offsets = opener.lineEscapes.get(text) ?? new Set<number>()
    for (const at of offsets) addProbeEscape(probeWriter, text, at)
    return offsets.size > 0
  })
  if (escaped.length === 0) return
  const source = `${writeInlines(probeWriter, line, c.flags)}\n`
  const parsed = parseChunk(c.w, source).children
  const block = parsed[0]
  if (parsed.length !== 1 || block?.type !== 'paragraph') return
  const probe = createCheck(c.w, true)
  const report = opener === c && leaf !== null
  probe.flags = c.flags
  probe.source = source
  compareInlines(probe, line, block.children, owner)
  for (const escape of probe.escapes) c.openedLines.push({ escape, construct: report && probe.constructs.has(escape) })
}

/**
 * Place the escapes `repairOpenedLine` found. They wait for the line openers of the round (`escapeOpeners`), which a
 * repair placed on the same text first would keep from the line.
 */
export function placeOpenedLineEscapes(c: Check): void {
  for (const { escape: [text, at], construct } of c.openedLines) {
    if (escapeAt(c, text, at) && construct) c.constructs.add(c.escapes.at(-1)!)
  }
  c.openedLines = []
}

/**
 * The line at `nodes[from]` starts the content of a leaf that opened on an attribute line above it. Its opener is no
 * reported construct; its repairs are read behind the escape a bulk kind or a verify parse would give it.
 */
function repairContentLine(c: Check, nodes: readonly Node[], from: number, owner: Node): void {
  const line = nodes.slice(from)
  const proposed = createCheck(c.w, true)
  // The line alone: its own opener takes the escape, not the attribute lines above it.
  escapeLineStart(proposed, line, 0, owner)
  repairOpenedLine(c, line, owner, null, proposed)
}

/** The leaf of `opened` that holds the inlines of its first line, as a heading does, or null. */
function lineLeaf(opened: Node): Node | null {
  const line = opened.pos?.startLine
  for (let node: Node | undefined = opened; node !== undefined && node.pos?.startLine === line;
    node = childNodes(node)[0]) {
    if (isLeafBlock(node)) return childNodes(node)[0]?.pos?.startLine === line ? node : null
  }
  return null
}

/** The nodes of `nodes` before its first break. */
function lineNodes(nodes: readonly Node[]): readonly Node[] {
  const end = nodes.findIndex(isBreak)
  return end < 0 ? nodes : nodes.slice(0, end)
}

/**
 * C2-W-088: behind a paragraph whose first line read as another block, the comparison goes on from the next line of
 * the paragraph that a parsed paragraph starts or continues too. Always false: the blocks behind are not compared.
 */
export function resumeLeafLine(c: Check, e: Node | undefined, as: readonly Node[], from: number): false {
  const base = as[from]?.pos?.startLine
  if (e !== undefined && base !== undefined) resumeLines(c, e, base, base + 1, as.slice(from))
  return false
}

/** Explicit break nodes still need the ordinary opener and escape comparisons. */
function hasEmbeddedLine(block: Node | undefined): boolean {
  return block?.type === 'paragraph' && block.children.some(child =>
    child.type === 'image' ? child.alt?.includes('\n') : 'value' in child && typeof child.value === 'string' && child.value.includes('\n'))
}

/** Extra blocks from a split must not displace unchanged siblings that follow it. */
export function alignedBlockEnd(c: Check, expected: readonly Node[], read: readonly Node[]): number {
  let end = expected.length
  const extra = read.length - end
  if (extra <= 0) return end
  while (end > 1) {
    const block = expected[end - 1]
    const actual = read[end - 1 + extra]
    if (block === undefined || actual === undefined || !writerEqual(c.w, block, actual)) break
    end--
  }
  return end < expected.length && hasEmbeddedLine(expected[end - 1]) ? end : expected.length
}

/** C2-W-124: a split can leave several lines of text in place of one structured inline. */
export function interruptedInline(c: Check, blocks: readonly Node[], parsed: readonly Node[]): Node | undefined {
  for (const [i, expected] of blocks.entries()) {
    const read = parsed[i]
    if (read && writerEqual(c.w, expected, read)) continue
    // Beyond the first changed block a fragment could stand in for an unrelated sibling.
    if (expected.type !== 'paragraph' || read?.type !== 'paragraph' || !hasEmbeddedLine(expected)) return
    const missing = lostAfterPrefix(expected.children, read.children)
    return isBreak(missing) ? undefined : missing
  }
}

/** Compare a parsed text against the entire supplied run, keeping original node identities. */
function lostAfterPrefix(children: readonly Node[], parsed: readonly Node[]): Node | undefined {
  let at = 0
  for (const actual of parsed) {
    const node = children[at]
    if (!node) return
    if (actual.type === 'text') {
      // Adjacent supplied texts coalesce, and a lost opener can join the same run.
      const texts = leadingTexts(children, at)
      const prefix = joinedValue(texts)
      if (!actual.value.startsWith(prefix)) return
      at += texts.length
      if (actual.value === prefix) continue
      return children[at]
    }
    // A surviving inline can independently lose an attribute.
    if (node.type !== actual.type) return
    at++
  }
}

/** C2-W-088: the same for a paragraph whose parse `as[at]` ended on an earlier line, as a block opener interrupted it. */
export function resumeEndedLeaf(c: Check, e: Node | undefined, as: readonly Node[], at: number): void {
  const a = as[at]
  const pos = a?.pos
  if (e === undefined || pos === undefined || a?.type !== 'paragraph' || at + 1 >= as.length) return
  // Only a parse with fewer lines than the tree paragraph's breaks ended early; others need no walk.
  if (e !== c.splitLeaf && childNodes(e).filter(isBreak).length <= pos.endLine - pos.startLine) return
  resumeLines(c, e, pos.startLine, pos.endLine + 1, as.slice(at + 1))
}

/**
 * Compare the inlines of paragraph `e` from its first line at or below `min` that a paragraph of `roots` reads too.
 * A line of `e` where `roots` opens another block reports its opener first (C2-W-092).
 */
function resumeLines(c: Check, e: Node, base: number, min: number, roots: readonly Node[]): void {
  if (!c.stageB || e.type !== 'paragraph') return
  const lines = new LineStarts(roots, c.source?.split('\n') ?? [])
  const children = e.children
  let line = base
  for (const [k, node] of children.entries()) {
    line += nodeBreaks(c, node)
    if (!endsLine(c, node, e) || line < min || k + 1 === children.length) continue
    const found = lines.at(line)
    // C2-W-092: a line of a line block opened above has no opener of its own; it is one where it would interrupt `e`.
    if (found === 'opener' || (found === 'line' && interruptsParagraph(c, children, k + 1))) {
      escapeOpenedLine(c, children, k + 1, e)
      repairOpenedLine(c, children.slice(k + 1), e, lines.opened)
    } else if (found === 'content') repairContentLine(c, children, k + 1, e)
    else if (found !== null && found !== 'line') return compareInlines(c, children.slice(k + 1), found, e)
  }
}

/** Whether `node` ends a line of `e`: a break, or in a split leaf also a text with a line feed at its end. */
function endsLine(c: Check, node: Node, e: Node): boolean {
  return isBreak(node) || (e === c.splitLeaf && node.type === 'text' && node.value.endsWith('\n'))
}

/** The line at `nodes[from]` opened a block in the parse; its opener takes the escape unless it holds one. */
function escapeOpenedLine(c: Check, nodes: readonly Node[], from: number, owner: Node): void {
  const first = nodes[from]
  if (first?.type === 'text' && !isEscaped(c, first, 0)) escapeLineStart(c, nodes, from, owner)
}

/**
 * The line below attribute lines where `block` has its own opener, or 0: the first of its lines in `source` that is no
 * attribute line. A container whose first child starts on that line leaves it to the walk into that child.
 */
function openerLine(block: Node, source: readonly string[]): number {
  const pos = block.pos
  if (pos === undefined || block.type === 'paragraph') return 0
  let line = pos.startLine
  for (; line < pos.endLine; line++) {
    const text = (source[line - 1] ?? '').slice(pos.startColumn - 1).replace(/[ \t]+$/u, '')
    if (!isAttributeLine(text, 0, text.length)) break
  }
  if (line === pos.startLine) return 0
  return !isLeafBlock(block) && childNodes(block)[0]?.pos?.startLine === line ? 0 : line
}

/** What the parsed blocks hold at the start of each line, asked for in growing line order with one forward pass. */
class LineStarts {
  /** The blocks still to visit, in reverse document order; leaf blocks are not entered. */
  private readonly pending: Node[]
  private block: Node | undefined
  private child = 0
  /** The block that opened at the line last asked for. */
  opened: Node | null = null
  /** The line below its attribute lines where the block that last opened has its own opener, or 0. */
  private openerBelow = 0

  /** The lines of the written source the blocks were parsed from. */
  private readonly source: readonly string[]

  constructor(roots: readonly Node[], source: readonly string[]) {
    this.source = source
    this.pending = [...roots].reverse()
    this.block = this.pending.pop()
    this.enter()
  }

  /**
   * The inlines of a paragraph from the start of `line` on, 'opener' where another block starts there, 'line' where a
   * line of a line block starts there, 'content' where a block has its own opener there below attribute lines, or null.
   */
  at(line: number): readonly Node[] | 'opener' | 'line' | 'content' | null {
    if (line === this.openerBelow) return 'content'
    for (let block = this.block; block !== undefined; block = this.next()) {
      const pos = block.pos
      if (pos === undefined || pos.startLine > line) return null
      if (pos.startLine === line) return this.starting(block)
      if (block.type === 'paragraph' && pos.endLine >= line) return this.continuing(block.children, line)
      if (openerLine(block, this.source) === line) {
        this.next()
        return 'content'
      }
    }
    return null
  }

  private next(): Node | undefined {
    this.block = this.pending.pop()
    this.child = 0
    this.enter()
    return this.block
  }

  private enter(): void {
    if (this.block !== undefined && !isLeafBlock(this.block)) pushReversed(this.pending, childNodes(this.block))
  }

  private starting(block: Node): readonly Node[] | 'opener' | 'line' {
    if (block.type === 'paragraph') return block.children
    this.openerBelow = openerLine(block, this.source)
    this.opened = block
    this.next()
    return block.type === 'line' ? 'line' : 'opener'
  }

  /** The inlines of a paragraph that continues on `line`, from its start on. */
  private continuing(kids: readonly Node[], line: number): readonly Node[] | null {
    for (; this.child + 1 < kids.length; this.child++) {
      const next = kids[this.child + 1]?.pos?.startLine
      if (next !== undefined && next > line) return null
      if (isBreak(kids[this.child]) && next === line) return kids.slice(this.child + 1)
    }
    return null
  }
}

/**
 * C2-W-088, C2-W-125: the bare parse read the leading lines of paragraph `e` as attribute lines of its parse `a`, the
 * first of them holding an inline node. On a line that holds one, the line-start brace reads on into it and takes the
 * row-one backslash, which gives no kind; the first line of plain text reports its line kind `{`. Returns the number of
 * children those lines span, which the comparison skips.
 */
export function escapeAttributeLines(c: Check, e: Node, a: Node): number {
  const lines = c.stageB && e.type === 'paragraph' ? attributeLineCount(a) : 0
  if (lines <= 0) return 0
  const children = childNodes(e)
  let start = 0
  let kind = false
  for (let at = 0, line = 0; at < children.length && line < lines; at++) {
    if (!isBreak(children[at])) continue
    const first = children[start]
    if (first?.type !== 'text' || !isBraceLine(c, first, children.slice(start, at))) return 0
    if (at === start + 1 && !kind) kind = reportBraceLine(c, children, start, e)
    else escapeAt(c, first, 0)
    start = at + 1
    line++
  }
  return start
}

/** The lines above the first inline of the parsed paragraph `a`, which its attribute lines fill. */
function attributeLineCount(a: Node): number {
  const first = childNodes(a)[0]?.pos?.startLine
  const start = a.pos?.startLine
  return first === undefined || start === undefined ? 0 : first - start
}

/** The line `line`, led by the text `first`, is written as an attribute line. */
function isBraceLine(c: Check, first: TextNode, line: readonly Node[]): boolean {
  const text = writeInlines(c.w, line, c.flags).replace(/[ \t]+$/u, '')
  return first.value.startsWith(OPEN_BRACE) && isAttributeLine(text, 0, text.length)
}

/** The brace line at `nodes[from]` reports its line kind `{`. */
function reportBraceLine(c: Check, nodes: readonly Node[], from: number, owner: Node): true {
  escapeLineStart(c, nodes, from, owner)
  const last = c.escapes.at(-1)
  if (last !== undefined && last[0] === nodes[from]) c.constructs.add(last)
  return true
}
