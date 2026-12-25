// Group blocks and classify repair escapes by their tree shape.
import { BRACKET_CLOSE, BRACKET_OPEN, LABEL_MARK, NOTE_OPEN, OPEN_BRACE, isOrderedDelimiter } from './write-tables.ts'
import { pushAll } from './arrays.ts'
import { treesEqual } from './ast-json.ts'
import { childNodes, type DocumentNode, forEachSlot, type Node, SOURCE_ORDER, type TextNode } from './ast.ts'
import { BRACED_MARKS, BRACED_NODES } from './inline-tables.ts'
import { followsContainerDirectly, joinsIndentedRun } from './write-block-departure.ts'
import { blankLinesBetween, commentLinesEnd, followingAttributes, writeBlocks } from './write-block-sequence.ts'
import { type Check, exhausted, hasNoSpelling, parseChunk, withLostContentRead } from './write-check.ts'
import { escapeKindsBeside, escapePartnerClosers, locateTexts, type TextStarts } from './write-kinds.ts'
import { noteRead, noteWholeTest, READ_CLOSER_KINDS, READ_WHOLE_TRIALS } from './write-passes.ts'
import { addEscapes } from './write-layout-sidecar.ts'
import { collapsedReferenceTexts } from './write-lint.ts'
import { certainPairs, holdsCaretPair, startsWithCaret } from './write-pending-note.ts'
import { pruneGroupEscapes } from './write-prune-rounds.ts'
import { leafBlocks } from './write-text-nodes.ts'
import { RecoveryLimit } from './write-readback.ts'
import { compareGroup, finishWriterLint, restoreGroup, saveGroup } from './write-repair-group.ts'
import { addRequested, reportStageBLosses } from './write-repair-stageb.ts'
import { groupNodes, resetLines, withinRepairBudget } from './write-repair-state.ts'
import { lineEndCrs } from './write-line-end-cr.ts'
import { signHeadRepairs, signTailRepairs } from './write-sign-runs.ts'
import { keepLosses, lose, type LossMark, markLosses, type RepairWriter, rollBackLosses, type Writer } from './write-state.ts'
import { readsBack, writerEqual } from './write-plan-readback.ts'
import { textsBelow } from './write-text-nodes.ts'

const LINE_LEAVES: readonly string[] = ['code', 'literal_inline', 'math', 'raw_inline', 'comment', 'critic_comment']

function isAsciiAlphanumeric(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

/** Whether a line of `value` after the first starts as a block opener can: with a mark, or a number before `.` or `)`. */
function hasOpenerLine(value: string): boolean {
  for (let at = value.indexOf('\n'); at >= 0; at = value.indexOf('\n', at + 1)) {
    let start = at + 1
    while (value[start] === ' ' || value[start] === '\t') start++
    if (start >= value.length || value[start] === '\n') continue
    if (!isAsciiAlphanumeric(value.charCodeAt(start))) return true
    let end = start
    while (end < value.length && isAsciiAlphanumeric(value.charCodeAt(end))) end++
    if (isOrderedDelimiter(value[end])) return true
  }
  return false
}

/** A split can shift a later, equal value into a lost leaf's position. Only
 * trust positional matches when all occurrences of that value survived. */
class LeafReadback {
  private readonly counts = new Map<string, number>()

  count(node: Node, delta: number, depth = 0): void {
    if (depth > MAX_LEAF_DEPTH) return
    if (LINE_LEAVES.includes(node.type)) {
      if ('value' in node && typeof node.value === 'string' && node.value.includes('\n')) {
        const key = node.type + ':' + node.value
        this.counts.set(key, (this.counts.get(key) ?? 0) + delta)
      }
      return
    }
    for (const child of childNodes(node)) this.count(child, delta, depth + 1)
  }

  intact(node: Node, value: string, read?: Node): boolean {
    return read?.type === node.type && 'value' in read && read.value === value &&
      this.counts.get(node.type + ':' + value) === 0
  }
}

export function checkLeafLines(w: RepairWriter, group: readonly Node[], parsed: readonly Node[]): void {
  const leaves = new LeafReadback()
  for (const node of group) leaves.count(node, 1)
  for (const node of parsed) leaves.count(node, -1)
  group.forEach((node, at) => refuseLeafLines(w, node, 0, leaves, parsed[at]))
}

/** C2-W-016: a possible block opener warrants a loss only for an unread leaf. */
export function refuseLeafLines(w: RepairWriter, node: Node, depth: number, leaves?: LeafReadback, read?: Node): void {
  if (depth > MAX_LEAF_DEPTH) return
  if (LINE_LEAVES.includes(node.type)) {
    const value = 'value' in node && typeof node.value === 'string' ? node.value : ''
    if (hasOpenerLine(value) && !leaves?.intact(node, value, read)) lose(w, node, 'value')
    return
  }
  const parsed = read?.type === node.type ? childNodes(read) : undefined
  childNodes(node).forEach((child, at) => refuseLeafLines(w, child, depth + 1, leaves, parsed?.[at]))
}

type GroupBoundaryWriter = RepairWriter & Pick<Writer,
  'facts' | 'forms' | 'topBlocks' | 'bareDotLead' | 'lead' | 'extensions' | 'softBreakDivs' | 'openerRuns' | 'readComments'>

/** Whether `node` is written into one group with the block `before` above it. */
function joinsGroup(w: GroupBoundaryWriter, before: Node, node: Node): boolean {
  // C2-W-155: an indented block reads back only with the blocks below it down to the typed-opener paragraph.
  if (joinsIndentedRun(w, before)) return true
  // C2-B-016: a description mark reads differently below a description list, also behind a blank line.
  if (node.type === 'paragraph') return before.type === 'definition_list' || followsContainerDirectly(w, before, node)
  return node.type === 'comment' && blankLinesBetween(w, before, null, node, false) === 0
}

/**
 * The end of the group of blocks that starts at `from`: the blocks behind it that no blank line
 * separates from it, and what the block before reads differently.
 */
// `prior` is the block before `at` behind its comments, and `following` the block after the comment lines behind `at`.
function isBridged(w: Pick<Writer, 'bareDotLead' | 'lead' | 'facts' | 'extensions' | 'softBreakDivs'>,
  nodes: readonly Node[], prior: Node | undefined, at: number, following: Node | undefined): boolean {
  if (prior?.type !== 'list' && prior?.type !== 'definition_list' && prior?.type !== 'footnote') return false
  const node = nodes[at]
  return followingAttributes(w, node?.type === 'comment' ? following : node) !== ''
}

export function groupEnd(w: GroupBoundaryWriter, nodes: readonly Node[], from: number): number {
  let end = from + 1
  // The last block of the group that is no comment, and the first block behind the comment lines after `end`: kept
  // as the group grows, so a run of comments is walked once rather than once per comment.
  let priorAt = nodes[from]?.type === 'comment' ? from - 1 : from
  let after = -1
  while (end < nodes.length) {
    const before = nodes[end - 1]!
    const node = nodes[end]!
    if (after <= end) after = commentLinesEnd(nodes, end)
    const bridged = isBridged(w, nodes, nodes[priorAt], end, nodes[after])
    const hoisted = node.type === 'comment' && bridged
    const belongs = before.type === 'comment' && bridged
    if (!hoisted && !belongs && !joinsGroup(w, before, node)) break
    if (node.type !== 'comment') priorAt = end
    end++
  }
  return end
}

// The nesting of inline nodes stays under the depth cap of the parser.
const MAX_LEAF_DEPTH = 200

/** Text nodes in source order, so a trial sees the escapes already placed to its left. */
function textOrder(nodes: readonly Node[], order: Map<Node, number>): Map<Node, number> {
  for (const node of nodes) {
    if (node.type === 'text') order.set(node, order.size)
    forEachSlot(node, (slot) => void textOrder(slot, order), SOURCE_ORDER)
  }
  return order
}

/** Parse a C2-W-125 trial with one candidate escape in the current group spelling. */
export function groupTree(w: Writer, group: readonly Node[], first: boolean, escapes: Map<TextNode, number[]>): DocumentNode {
  w.escapes = escapes
  w.lines = []
  w.lead = null
  w.starts.clear()
  writeBlocks(w, group, '', 0, false)
  return parseChunk(w, `${first ? '' : '\n'}${w.lines.join('\n')}\n`)
}

/**
 * C2-W-125: once every other form lost a node, a trial that gives the tree with every placed escape is taken, though
 * it changes nothing with the text to its right bare, as the caret of `^[a\^[b][[b]\]]` that the closer behind it needs.
 */
function givesTree(
  w: Writer, group: readonly Node[], first: boolean, placed: Map<TextNode, number[]>, node: TextNode, at: number,
): boolean {
  const all = new Map(placed)
  all.set(node, [...(placed.get(node) ?? []), at].sort((a, b) => a - b))
  const parsed = groupTree(w, group, first, all).children
  return parsed.length === group.length && parsed.every((block, index) => writerEqual(w, group[index]!, block) ||
    treesEqualDefined(withLostContentRead(w, group[index]!), block))
}

/**
 * C2-A-175: a ruby or small caps has no spelling, so its loss alone is no sign of a pass that failed, where the group
 * reads back as its tree with each such node read as its content.
 */
export function onlyUnspelledLost(w: Writer, group: readonly Node[], first: boolean, reported: number,
  read?: DocumentNode): boolean {
  if (!w.losses.nodes.slice(reported).every((node) => node !== null && hasNoSpelling(w, node))) return false
  const parsed = read?.children ?? parseChunk(w, `${first && !w.blankFirst ? '' : '\n'}${w.lines.join('\n')}\n`).children
  return readsAsLost(w, group, parsed, read !== undefined)
}

/** Whether `parsed` is `group` with each lost node of it read as its content. */
export function readsAsLost(w: Writer, group: readonly Node[], parsed: readonly Node[], whole = true): boolean {
  return parsed.length === group.length &&
    parsed.every((block, index) => treesEqual(withLostContentRead(w, group[index]!, whole) ?? group[index]!, block))
}

function treesEqualDefined(expected: Node | undefined, actual: Node): boolean {
  return expected !== undefined && treesEqual(expected, actual)
}

/** Whether a trial escape changes the tree with earlier escapes in place, or gives it in a form of `wholeTrials`. */
export function isAsked(w: Writer, group: readonly Node[], first: boolean, node: TextNode, at: number): boolean {
  const placed = w.escapes
  const lines = w.lines
  const lead = w.lead
  const leadSkip = w.leadSkip
  const starts = new Map(w.starts)
  const order = textOrder(group, new Map())
  const rank = order.get(node) ?? -1
  const left = new Map<TextNode, number[]>()
  for (const [text, offsets] of placed) {
    const own = order.get(text) ?? -1
    if (own < rank) left.set(text, offsets)
    else if (text === node) left.set(text, offsets.filter((offset) => offset < at))
  }
  const escaped = new Map(left)
  escaped.set(node, [...(left.get(node) ?? []), at])
  const without = groupTree(w, group, first, left)
  let asked = !treesEqual(groupTree(w, group, first, escaped), without)
  if (!asked) {
    noteRead(w, READ_WHOLE_TRIALS)
    asked = w.wholeTrials && givesTree(w, group, first, placed, node, at)
    if (!w.wholeTrials) {
      const kept = new Map([...placed].map(([text, offsets]) => [text, [...offsets]]))
      noteWholeTest(w, () => givesTree(w, group, first, kept, node, at))
    }
  }
  w.escapes = placed
  w.lines = lines
  w.lead = lead
  w.leadSkip = leadSkip
  w.starts.clear()
  for (const [key, value] of starts) w.starts.set(key, value)
  return asked
}


/** C2-W-088: backtick trials that the test kept stopped a code span of the parse, which reports the backtick kind. */
export function keepCodeTrial(check: Check): void {
  const kept = (trial: [TextNode, number]): boolean => check.codeTrials.has(trial) && check.escapes.includes(trial)
  if (check.trials.length > 0 && check.trials.every(kept)) check.trials = []
}

/** C2-W-088 (CC-1568): every opener of each reported kind; a backslash of a C2-W-125 closer repair gives no kind. */
export function escapeReportedKinds(w: Pick<Writer, 'closerKinds' | 'pass'>,
  check: Check, group: readonly Node[]): void {
  // The comparison can reach a missing tree node before it reaches a construct in that
  // node's text. If the read-back parse opened a construct on the trial's text brace,
  // it is a reported opener rather than a C2-W-125 trial.
  const located = check.source === null || check.trials.length === 0 ? undefined : locateTexts(check, group, check.source)
  if (located !== undefined) {
    const opened = parsedStarts(check.w.parsed)
    check.trials = check.trials.filter(([node, at]) => !trialOpensBracedConstruct(check, node, at, located, opened))
  }
  const closers = new Set([...check.closers, ...check.readOn])
  // The switch changes the pass only where the asked escapes it keeps from giving a kind would add one.
  if (escapeKindsBeside(check, group, closers, w.closerKinds, located)) noteRead(w, READ_CLOSER_KINDS)
  escapePartnerClosers(check, group)
}

function trialOpensBracedConstruct(
  check: Check, text: TextNode, at: number, { bytes, starts }: TextStarts, opened: ParsedStarts,
): boolean {
  const kind = BRACED_MARKS.indexOf(text.value[at + 1] ?? '')
  const type = kind < 0 ? undefined : BRACED_NODES[kind]
  const source = check.source
  const parsed = check.w.parsed
  if (text.value[at] !== OPEN_BRACE || type === undefined || source === null || parsed === null) return false
  const located = starts.get(text)
  if (located === undefined) return false
  const [start, escapes] = located
  let before = 0
  while (escapes[before] !== undefined && escapes[before]! < at) before++
  const sourceAt = start + at + before
  if (source[sourceAt] !== OPEN_BRACE) return false
  return opened(type, bytes[sourceAt]!)
}

/**
 * Whether the parse holds a node of a type at a start offset. The nodes are walked once, on the first question, for
 * all trials of a round rather than once per trial.
 */
type ParsedStarts = (type: string, offset: number) => boolean

function parsedStarts(parsed: DocumentNode | null): ParsedStarts {
  let starts: Map<string, Set<number>> | null = null
  return (type, offset) => {
    if (starts === null) {
      starts = new Map()
      const pending: Node[] = [...parsed?.children ?? []]
      for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
        const at = node.pos?.startOffset
        if (at !== undefined) starts.set(node.type, (starts.get(node.type) ?? new Set<number>()).add(at))
        pushAll(pending, childNodes(node))
      }
    }
    return starts.get(type)?.has(offset) === true
  }
}

/**
 * One round of the test of C2-W-089 on the group `group`, which stands in `w.lines`. Returns
 * false when the group reads back as its blocks. C2-W-088 places all escapes reported by the same read-back parse.
 */

/** The backslashes of the signs, and the round for the text run that the first of them leaves on its own. */
const MAX_JOINED_SIGN_ROUNDS = 4

/**
 * C2-W-117: the group did not read back and keeps a loss. Where a text joins a sign of the tree (C2-W-090), the form
 * with that sign escaped replaces it if it reports fewer losses. It is optional, so a spent budget (C2-W-133) refuses nothing.
 */
export function spellJoinedSigns(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, end: number,
  mark: LossMark): void {
  if (!w.losses.nodes.slice(mark.entries).some((node) => node?.type === 'smart_punctuation')) return
  if (w.losses.entries.slice(mark.entries).some((entry) => entry.code === 'writer-refused')) return
  const start = w.work.chars
  try {
    const heads = [...signHeadRepairs(w.work, groupNodes(group)), ...signTailRepairs(w.work, groupNodes(group))]
      .filter(([text, at]) => w.escapes.get(text)?.includes(at) !== true)
    const trial: OptionalForm = { start, rounds: MAX_JOINED_SIGN_ROUNDS, prune: true, keepsShape: false }
    if (heads.length > 0) takeFewerLosses(w, document, group, first, end, mark, trial, () => { addEscapes(w, heads) })
  } finally {
    w.work.spent += w.work.chars - start
  }
}

/**
 * C2-I-089, C2-W-125 case eight: the group did not read back and keeps a loss. The first form that reads back replaces it:
 * the escapes as they are with every caret of a link escaped, or, once every other form failed (`brackets`), with every
 * bracket of the text around a text `^[` escaped too, but no note opener. The first is for a caret pair that no note lets
 * form, whose caret the later forms can leave bare.
 */
export function spellPendingNotes(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, end: number,
  mark: LossMark, brackets: boolean): boolean {
  if (w.losses.entries.slice(mark.entries).some((entry) => entry.code === 'writer-refused')) return false
  const labels = collapsedReferenceTexts(group)
  const leaves = leafBlocks(group).filter((leaf) => groupNodes([leaf]).some((node) =>
    startsWithCaret(node) && (brackets || !holdsCaretPair(w.caretPairs, node))))
    .map((leaf) => textsBelow(leaf).filter((text) => !labels.has(text)))
    .filter((texts) => texts.some((text) => text.value.includes(NOTE_OPEN)))
  if (leaves.length === 0) return false
  const start = w.work.chars
  const carets = [...w.caseEightLinks]
  w.caseEightLinks.clear()
  try {
    return takeFewerLosses(w, document, group, first, end, mark, { start, rounds: 1, prune: false, keepsShape: true }, () => {
      for (const texts of brackets ? leaves : []) {
        for (const text of texts) dropEscapes(w, text, LABEL_CHARS)
        addEscapes(w, bracketsAroundNote(texts))
      }
      // The label of a collapsed reference is its key too, so a backslash before its caret changes the key.
      if (brackets) for (const text of labels.keys()) dropEscapes(w, text, LABEL_MARK)
    })
  } finally {
    for (const link of carets) w.caseEightLinks.add(link)
    w.work.spent += w.work.chars - start
  }
}

const LABEL_CHARS = '[]^'

/** Only the escapes of brackets and carets give way: one of a block marker or another kind keeps the shape of the leaf. */
function dropEscapes(w: Writer, text: TextNode, characters: string): void {
  const kept = w.escapes.get(text)?.filter((at) => !characters.includes(text.value[at] ?? ' '))
  if (kept === undefined) return
  if (kept.length > 0) w.escapes.set(text, kept)
  else w.escapes.delete(text)
}

/** Each `[` that opens no note, and each `]` behind the first note opener. */
function bracketsAroundNote(texts: readonly TextNode[]): [TextNode, number][] {
  const found: [TextNode, number][] = []
  let pending = false
  for (const text of texts) {
    for (const { 0: bracket, index } of text.value.matchAll(/\^\[|[[\]]/gu)) {
      if (bracket === NOTE_OPEN) pending = true
      else if (bracket === BRACKET_OPEN || pending) found.push([text, index])
    }
  }
  return found
}

interface OptionalForm {
  readonly start: number
  readonly rounds: number
  readonly prune: boolean
  /** Whether the form may not lose more nodes than the first one, however few fields it loses. */
  readonly keepsShape: boolean
}

/** The CR of a line end has no spelling in either form and is reported once the form is chosen, so it does not count. */
function takeFewerLosses(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, end: number,
  mark: LossMark, trial: OptionalForm, change: () => void): boolean {
  const ends = new Set(lineEndCrs(group, new Set()))
  const count = (): number => w.losses.nodes.slice(mark.entries).filter((node) => node === null || !ends.has(node)).length
  const structures = (): number => w.losses.entries.slice(mark.entries).filter((entry) => entry.code === 'structure-unspellable').length
  const before = count()
  const shape = trial.keepsShape ? structures() : Infinity
  const saved = saveGroup(w, end)
  const putBack = keepLosses(w, mark)
  try {
    change()
    if (escapedForm(w, document, group, first, mark, trial) && count() < before && structures() <= shape) return true
  } catch (error) {
    if (!(error instanceof RecoveryLimit)) throw error
  }
  rollBackLosses(w, mark)
  putBack()
  restoreGroup(w, saved)
  return false
}

/** Writes the group and reports its losses; false where the budget is spent. */
function escapedForm(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, mark: LossMark,
  { start, rounds, prune }: OptionalForm): boolean {
  for (let round = 1; ; round++) {
    rollBackLosses(w, mark)
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (!withinRepairBudget(w, start)) return false
    const check = compareGroup(w, document, group, first, true, undefined, true)
    if (check.readsBack) {
      if (prune) pruneGroupEscapes(w, group, first)
      // A prune that spends the budget refuses the group, and this form is optional.
      return w.losses.entries.at(-1)?.code !== 'writer-refused'
    }
    if (round < rounds && addRequested(w, group, check)) continue
    reportStageBLosses(w, group, check, check, mark.entries)
    return true
  }
}

/**
 * The first write of the group, with the carets bare where all form behind a text note for certain, and its comparison where
 * that text reads back. If it does not, the group is written again with every caret escaped.
 */
export function writeFirst(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, start: number): Check | null {
  const losses = markLosses(w)
  resetLines(w)
  if (w.notePairs.length > 0) w.notePairs = []
  w.noteGroup = group
  writeBlocks(w, group, '', 0, false)
  w.noteGroup = null
  if (w.noteCarets.size === 0) return null
  if (w.losses.entries.length === losses.entries && withinRepairBudget(w, start)) {
    const check = compareGroup(w, document, group, first, true)
    if (check.readsBack && w.losses.entries.length === losses.entries) return check
  }
  w.noteCarets = new Set()
  rollBackLosses(w, losses)
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  return null
}

/**
 * Stage B places the backslash of a leading caret as it writes, before a parse missed the pair. In a group without a
 * loss, a caret behind a text `^[` loses it again where the pair forms bare (C2-I-089): there it is a defect (C2-W-088).
 */
export function bareNoteCarets(w: Writer, group: readonly Node[], first: boolean, end: number): void {
  const pairs = w.notePairs
  if (pairs.length === w.noteCarets.size) return
  const start = w.work.chars
  const carets = new Set(pairs)
  const others = escapesWithout(w, pairs, false)
  // The bare candidate takes no escape at all.
  if (others.size > 0 && writeBare(w, group, first, end, start, carets, new Map())) {
    finishWriterLint(w, group, first, end)
  } else if (!holdsCloser(others, noteTexts(group, carets)) && !writeBareBeside(w, group, first, end, start, pairs, others)) {
    // The label of the others may read as a footnote key.
    const certain = certainPairs(w)
    const open = pairs.filter((pair) => certain.has(pair))
    if (open.length > 0 && open.length < pairs.length) {
      writeBare(w, group, first, end, start, certain, escapesWithout(w, open, false))
    }
    writeBareInTurn(w, group, first, end, start, pairs)
  }
  w.work.spent += w.work.chars - start
}

// Each turn writes and reads the whole group, so their number does not grow with the group (C2-W-133).
const BARE_TURNS = 4

/**
 * C2-W-088: a pair that needs its backslash does not keep that of the others. The first remaining pairs in turn lose
 * their backslash where the group still reads back, within the budget of C2-W-133.
 */
function writeBareInTurn(w: Writer, group: readonly Node[], first: boolean, end: number, start: number, pairs: Writer['notePairs']): void {
  const escaped = pairs.filter((pair) => !w.noteCarets.has(pair)).slice(0, BARE_TURNS)
  for (const pair of escaped) {
    if (exhausted(w) || !withinRepairBudget(w, start)) return
    writeBare(w, group, first, end, start, new Set([...w.noteCarets, pair]), escapesWithout(w, [pair], false))
  }
}

/**
 * The texts beside a pair of `carets` or beside a node that holds one: an escaped closer among them is one of the note
 * (C2-W-125 case eight), which stays pending through the nodes it stands before.
 */
function noteTexts(group: readonly Node[], carets: ReadonlySet<Node>): Set<Node> {
  const texts = new Set<Node>()
  const holds = (node: Node): boolean => {
    if (carets.has(node)) return true
    const children = childNodes(node)
    // Every child is visited: a second pair further down adds its own texts.
    const found = children.map(holds).some(Boolean)
    if (found) for (const child of children) if (child.type === 'text') texts.add(child)
    return found
  }
  for (const node of group) holds(node)
  return texts
}

/** Whether `escapes` hold a closer of the note: beside those, C2-W-125 case eight has decided which carets stay bare. */
function holdsCloser(escapes: Writer['escapes'], beside: ReadonlySet<Node>): boolean {
  return [...escapes].some(([text, at]) => beside.has(text) && at.some((offset) => text.value[offset] === BRACKET_CLOSE))
}

/** The bare carets beside the other escapes of the group, first without those of the note openers. */
function writeBareBeside(w: Writer, group: readonly Node[], first: boolean, end: number, start: number, pairs: Writer['notePairs'],
  others: Writer['escapes']): boolean {
  const carets = new Set(pairs)
  const open = escapesWithout(w, pairs, true)
  const opens = [...others].some(([text, at]) => at.length !== (open.get(text)?.length ?? 0))
  return (opens && writeBare(w, group, first, end, start, carets, open)) || writeBare(w, group, first, end, start, carets, others)
}

/** The escapes of the group without those of the leading carets of `pairs`, and with `openers` without any `^\[`. */
function escapesWithout(w: Writer, pairs: Writer['notePairs'], openers: boolean): Writer['escapes'] {
  const carets = new Set<Node | undefined>(pairs.map((pair) => pair.children[0]))
  const kept: Writer['escapes'] = new Map()
  for (const [text, escapes] of w.escapes) {
    const others = escapes.filter((at) => at === 0 ? !carets.has(text) : !(openers && text.value.startsWith(NOTE_OPEN, at - 1)))
    if (others.length > 0) kept.set(text, others)
  }
  return kept
}

/** Writes the group with `escapes` and `carets` bare, and keeps that where it reads back without a loss. */
function writeBare(w: Writer, group: readonly Node[], first: boolean, end: number, start: number,
  carets: ReadonlySet<Node>, escapes: Writer['escapes']): boolean {
  if (exhausted(w)) return false
  const saved = saveGroup(w, end)
  const before = w.noteCarets
  w.noteCarets = carets
  w.escapes = escapes
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (w.losses.entries.length === saved.losses.entries && withinRepairBudget(w, start) && readsBack(w, group, first)) return true
  w.noteCarets = before
  restoreGroup(w, saved)
  return false
}

/** C2-A-175: whether the group parsed last reads back but for the nodes that have no spelling, which are reported. */
export function lostWrapperOnly(w: Writer, group: readonly Node[], first: boolean, lossStart: number): boolean {
  return w.parsed !== null && w.losses.entries.length > lossStart && onlyUnspelledLost(w, group, first, lossStart, w.parsed)
}
