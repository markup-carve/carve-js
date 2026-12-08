// Stage B writer group repair and diagnostic accounting.
import { childNodes, forEachSlot, isBreak, type DocumentNode, type Node, type TextNode } from './ast.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { escaped as isEscapedAt } from './pair-marks.ts'
import { isBoundarySpace } from './unicode.ts'
import { isKey } from './write-attributes.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { caretLineEscapes } from './write-carets.ts'
import { protoRescue, repairedBracketBelow } from './write-check-stageb.ts'
import { earlyTextNoteClosers, parseChunk, repairBracketContent, repairNestedClosers, type Check } from './write-check.ts'
import { refuseLeafLines } from './write-group-shape.ts'
import { dropTextBraceRepairs, escapeKinds } from './write-kinds.ts'
import { addAsked, addEscapes, mergeEscapeOffsets, setForm } from './write-layout-sidecar.ts'
import { hasMarksBelow, pairEscapes, type Asked } from './write-pairs.ts'
import { groupEqual, readsBack } from './write-plan-readback.ts'
import { compareGroup, MAX_PAIR_ROUNDS, reportUnread, restoreGroup, saveGroup, type SavedGroup } from './write-repair-group.ts'
import { dropLinkFallback, groupNodes, refuseRepair, resetLines, WORK_FACTOR, WORK_FLOOR } from './write-repair-state.ts'
import { lose, type RepairWriter, type Writer } from './write-state.ts'
import type { WriterRun } from './write.ts'
/** C2-W-088: one bare comparison, one complete candidate and one reported-opener fallback. */
export function repairGroupStageB(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean,
  group: readonly Node[]): number {
  const end = from + group.length
  const start = w.work.chars
  const lossStart = w.losses.entries.length
  try {
  dropLinkFallback(w)
  w.linkFallback = false
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (w.lines.length === 0) return end
  if (!stageBWithinBudget(w, group, start)) return end
  const bare = compareGroup(w, document, group, first, true)
  if (bare.readsBack) {
    finishStageBLint(w, group, first, end)
    return end
  }
  // C2-W-005: when line one alone changes the block and the bare comparison asks for no
  // escape or alternate form, the candidate starts below one blank line.
  if (first && stageBInitialBlank(w, bare, group, lossStart)) w.blankFirst = true
  const original = saveGroup(w, end)
  const choices = stageBBareChoices(w, bare, group)
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (!stageBWithinBudget(w, group, start)) return end
  const verified = compareGroup(w, document, group, first && !w.blankFirst, true)
  if (verified.readsBack) {
    finishStageBLint(w, group, first && !w.blankFirst, end)
    run.stats.repaired++
    run.stats.work.push([w.lines.join('\n').length, w.work.chars - start])
    return end
  }
  if (stageBWithinBudget(w, group, start)) {
    stageBFallback(w, document, bare, verified, original, group, first, end, lossStart, choices, start)
  }
  run.stats.repaired++
  run.stats.work.push([w.lines.join('\n').length, w.work.chars - start])
  return end
  } finally {
    w.work.spent += w.work.chars - start
  }
}

/** C2-W-133 counts every group parse against the one document repair budget. */
function stageBWithinBudget(w: Pick<Writer, 'lines' | 'work' | 'losses'>, group: readonly Node[], start: number): boolean {
  const size = w.lines.reduce((total, line) => total + line.length + 1, 0) + 1
  const budget = Math.max(WORK_FLOOR, Math.max(w.work.source, w.work.written + size) * WORK_FACTOR)
  if (w.work.spent + w.work.chars - start + size <= budget) return true
  const host = group[0]
  if (host !== undefined) refuseRepair(w, host)
  return false
}

function stageBInitialBlank(w: Pick<Writer, 'lines' | 'parsed' | 'losses'>,
  bare: Check, group: readonly Node[], lossStart: number): boolean {
  // A literal leading BOM would become the source signature unless a blank line stands before it.
  if (group[0]?.type === 'paragraph' && w.lines[0]?.charCodeAt(0) === 0xfeff) return true
  return group[0]?.type === 'paragraph' && w.parsed?.children[0]?.type !== 'paragraph' &&
    w.losses.entries.length === lossStart && bare.losses.length > 0 &&
    bare.losses.every(([, field]) => field === null) && bare.escapes.length === 0 &&
    bare.forms.length === 0 && bare.constructs.size === 0
}

/** Prepare bulk kinds and table repairs from the one bare comparison. */
interface StageBChoices {
  moved: Set<[TextNode, number]>
  repairs: [TextNode, number][]
  reported: [TextNode, number][]
}

function stageBBareChoices(w: Writer, bare: Check, group: readonly Node[]): StageBChoices {
  if (bare.constructs.size > 0) dropBehind(bare)
  // A mismatch in an earlier line can ask for a later attribute-shaped line even when the bare parse
  // still holds its brace as text. Such a line reports no kind and needs no repair of its own.
  dropTextBraceRepairs(bare, group)
  // A parse that reads on from a tree node's own opener asks for its repair, not a bulk kind.
  for (const opener of bare.readOn) bare.constructs.delete(opener)
  const reported = [...bare.constructs]
  const caseEight = earlyTextNoteClosers(group, w, true)
  repairBracketContent(bare, group)
  repairNestedClosers(bare, group)
  escapeCommentText(bare, group)
  const repairs = bare.escapes.filter((escape) => !bare.constructs.has(escape))
  repairs.push(...caseEight)
  const splitNotes = splitTextNoteOpeners(group)
  const moved = new Set([...bare.constructs].filter(([node, at]) =>
    (caseEight.length > 0 || bare.earlyCloser) && node.value[at] === '[' &&
    (node.value[at - 1] === '^' || (at === 0 && splitNotes.has(node)))))
  const noKind = new Set([...moved, ...bare.closers, ...bare.escapes.filter((escape) => !bare.constructs.has(escape))])
  escapeKinds(bare, group, noKind)
  repairBracketContent(bare, group)
  repairNestedClosers(bare, group)
  const noteTexts = caseEight.length === 0 ? new Set<TextNode>() : textsInsideNotes(group)
  const strayCloser = new Set([...bare.closers].filter((escape) => caseEight.length > 0 && !noteTexts.has(escape[0]) &&
    !caseEight.some(([node, at]) => escape[0] === node && escape[1] === at)))
  bare.escapes = bare.escapes.filter((escape) => !moved.has(escape) && !strayCloser.has(escape))
  bare.escapes.push(...caseEight)
  dropCaseEightCaret(w)
  addEscapes(w, bare.escapes)
  for (const node of bare.forms) if (!repairedBracketBelow(bare, node)) setForm(w, node)
  return { moved, repairs, reported }
}

/**
 * Escapes behind a node give way to the reported kinds, which then may escape the same character; a backtick
 * behind a reported backtick opener keeps its case-six escape (C2-W-088, C2-W-125).
 */
function dropBehind(check: Check): void {
  const ticks = [...check.constructs].some(([node, at]) => node.value[at] === '`')
  check.escapes = check.escapes.filter((escape) => {
    const [node, at] = escape
    if (!check.behind.has(escape) || (ticks && node.value[at] === '`')) return true
    check.marks.get(node)?.delete(at)
    return false
  })
}

/** A line comment can erase its containing link before the comparison reaches its text opener. */
function escapeCommentText(check: Check, group: readonly Node[]): void {
  if (!check.source?.includes('%%')) return
  for (const node of groupNodes(group)) {
    if (node.type !== 'text') continue
    const value = node.value
    for (let at = value.indexOf('%%'); at >= 0; at = value.indexOf('%%', at + 2)) {
      if (at > 0 && isBoundarySpace(value.charCodeAt(at - 1)) && !isEscapedAt(value, at)) check.escapes.push([node, at])
    }
  }
}

/** Literal note content can need its own closer repair beside a text-note case-eight repair. */
function textsInsideNotes(group: readonly Node[]): Set<TextNode> {
  const texts = new Set<TextNode>()
  const pending = group.map((node) => ({ node, inside: false }))
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (item.node.type === 'text') {
      if (item.inside) texts.add(item.node)
      continue
    }
    for (const child of childNodes(item.node)) pending.push({ node: child, inside: item.inside || item.node.type === 'inline_footnote' })
  }
  return texts
}

/** A text note opener can straddle two adjacent text nodes of a supplied tree. */
function splitTextNoteOpeners(roots: readonly Node[]): Set<TextNode> {
  const found = new Set<TextNode>()
  const pending = [...roots]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const children = childNodes(node)
    for (let at = 1; at < children.length; at++) {
      const before = children[at - 1]
      const after = children[at]
      if (before?.type === 'text' && before.value.endsWith('^') && after?.type === 'text' && after.value.startsWith('[')) found.add(after)
    }
    pending.push(...children)
  }
  return found
}

/** Keep only reported openers when the complete candidate did not read back. */
function stageBFallback(w: Writer, document: DocumentNode, bare: Check, verified: Check, original: SavedGroup, group: readonly Node[],
  first: boolean, end: number, lossStart: number, choices: StageBChoices, start: number): void {
  const capRuns = depthCapRuns(group)
  const bulkState = saveGroup(w, end)
  const bulk = capRuns.size === 0 ? null : bulkState
  restoreGroup(w, original)
  dropCaseEightCaret(w)
  const reported = [...choices.reported, ...verified.constructs].filter((escape) => !choices.moved.has(escape))
  const labelTexts = collapsedReferenceTexts(group)
  const verifiedRepairs = verified.escapes.filter((escape) => !verified.constructs.has(escape) && !labelTexts.has(escape[0]))
  addEscapes(w, [...reported, ...choices.repairs, ...verifiedRepairs].filter(([text, at]) =>
    !labelTexts.has(text) || text.value[at] !== '['))
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  w.parsed = parseChunk(w, `${first && !w.blankFirst ? '' : '\n'}${w.lines.join('\n')}\n`)
  if (groupEqual(w, group, w.parsed.children)) {
    finishStageBLint(w, group, first && !w.blankFirst, end)
    return
  }
  const fallbackState = saveGroup(w, end)
  const fallback = compareGroup(w, document, group, first && !w.blankFirst, true, w.parsed)
  if (process.env.PROTO_TRACE) console.error('proto fallback', JSON.stringify(w.lines.join('|')), 'verify cons', [...verified.constructs].map(([n, a]) => `${a}:${n.value[a]}`).join(' '), 'verify forms', verified.forms.map((n) => n.type).join(' '), 'fb cons', [...fallback.constructs].map(([n, a]) => `${a}:${n.value[a]}`).join(' '), 'fb esc', fallback.escapes.length, 'fb forms', fallback.forms.map((n) => n.type).join(' '))
  if (w.lines.some((line) => line.includes('"'))) {
    const quoted = quotedAttributeOpeners(group)
    if (quoted.found) {
      if (stageBQuoteRescue(w, group, first, end, start, fallback, quoted.escapes)) return
    }
  }
  if (stageBDepthCapRescue(w, group, first, end, start, bulk, capRuns)) return
  if (stageBKindRescue(w, document, group, first, end, start, bulkState, choices, verified, verifiedRepairs, fallback)) return
  restoreGroup(w, fallbackState)
  reportStageBLosses(w, group, bare, verified, lossStart)
}

const PROTO_MODE = process.env.PROTO_7876 ?? 'loop'

/** carve#7872 kind rescue, then carve#7876 repeats the requested repairs and forms (prototype). */
function stageBKindRescue(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, end: number,
  start: number, bulk: SavedGroup, choices: StageBChoices, verified: Check, verifiedRepairs: readonly [TextNode, number][],
  fallback: Check): boolean {
  if (PROTO_MODE === 'off') return false
  const saved = saveGroup(w, end)
  restoreGroup(w, bulk)
  const kindCheck = fallback
  const fallbackRepairs = fallback.escapes.filter((escape) => !fallback.constructs.has(escape))
  kindCheck.escapes = [...choices.reported, ...verified.constructs, ...fallback.constructs].filter((escape) => !choices.moved.has(escape))
  escapeKinds(kindCheck, group)
  const added: [TextNode, number][] = [...kindCheck.escapes]
  if (PROTO_MODE !== 'kind') added.push(...verifiedRepairs, ...fallbackRepairs)
  addEscapes(w, added)
  if (PROTO_MODE !== 'kind' && process.env.PROTO_FORMS0 !== '0') for (const node of [...verified.forms, ...fallback.forms]) setForm(w, node)
  const rounds = PROTO_MODE === 'loop' ? 64 : 1
  for (let round = 0; round < rounds; round++) {
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (!stageBWithinBudget(w, group, start)) return true
    w.parsed = parseChunk(w, `${first && !w.blankFirst ? '' : '\n'}${w.lines.join('\n')}\n`)
    if (groupEqual(w, group, w.parsed.children)) {
      if (process.env.PROTO_TRACE) console.error('proto rescue ok round', round)
      finishStageBLint(w, group, first && !w.blankFirst, end)
      return true
    }
    if (round + 1 >= rounds) break
    protoRescue.on = PROTO_RELAX
    const failed = compareGroup(w, document, group, first && !w.blankFirst, true, w.parsed)
    protoRescue.on = false
    const before = JSON.stringify([...w.escapes].map(([, at]) => at)) + JSON.stringify([...w.forms.values()])
    const asked = failed.escapes.filter((escape) => PROTO_OPENERS || !failed.constructs.has(escape))
    addEscapes(w, asked)
    for (const node of failed.forms) if (!w.forms.has(node)) setForm(w, node)
    if (PROTO_ANCESTOR) {
      const parents = parentMap(group)
      for (const [lost] of failed.losses) {
        for (let up = parents.get(lost); up !== undefined; up = parents.get(up)) {
          if (process.env.PROTO_TRACE) console.error('   up', up.type, w.forms.get(up))
          if ((up.type === 'emphasis' || up.type === 'strong') && !w.forms.has(up)) { setForm(w, up); break }
        }
      }
    }
    const after = JSON.stringify([...w.escapes].map(([, at]) => at)) + JSON.stringify([...w.forms.values()])
    if (process.env.PROTO_TRACE) console.error('proto round', round, JSON.stringify(w.lines.join('|')), 'esc', failed.escapes.map(([n, a]) => `${JSON.stringify(n.value.slice(Math.max(0,a-3), a))}^${n.value[a]}`).join(' '), 'cons', [...failed.constructs].map(([n, a]) => `${a}:${n.value[a]}`).join(' '), 'forms', failed.forms.map((n) => n.type).join(' '), 'losses', failed.losses.map(([n, f]) => `${n.type}.${f}`).join(' '), 'closers', failed.closers.size)
    if (before === after) break
  }
  restoreGroup(w, saved)
  return false
}
const PROTO_ANCESTOR = process.env.PROTO_ANCESTOR === '1'
function parentMap(group: readonly Node[]): Map<Node, Node> {
  const parents = new Map<Node, Node>()
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    for (const child of childNodes(node)) { parents.set(child, node); pending.push(child) }
  }
  return parents
}
const PROTO_RELAX = process.env.PROTO_RELAX === '1'
const PROTO_OPENERS = process.env.PROTO_OPENERS === '1'

/** One bounded candidate for a quoted attribute opener or an opener exposed by the fallback. */
function stageBQuoteRescue(w: Writer, group: readonly Node[], first: boolean, end: number, start: number,
  fallback: Check, quotes: readonly [TextNode, number][]): boolean {
  const added = [...fallback.constructs, ...quotes]
  if (added.length === 0) return false
  const saved = saveGroup(w, end)
  addEscapes(w, added)
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (!stageBWithinBudget(w, group, start)) return true
  w.parsed = parseChunk(w, `${first && !w.blankFirst ? '' : '\n'}${w.lines.join('\n')}\n`)
  if (groupEqual(w, group, w.parsed.children)) {
    finishStageBLint(w, group, first && !w.blankFirst, end)
    return true
  }
  restoreGroup(w, saved)
  return false
}

/** Find quote offsets in apparent attribute values with a literal brace opener in one text scan. */
function quotedAttributeOpeners(group: readonly Node[]): { found: boolean; escapes: [TextNode, number][] } {
  const escapes: [TextNode, number][] = []
  let found = false
  for (const node of groupNodes(group)) {
    if (node.type !== 'text') continue
    const result = quotedOpenersInText(node)
    if (result.found) found = true
    escapes.push(...result.escapes)
  }
  return { found, escapes }
}

function quotedOpenersInText(node: TextNode): { found: boolean; escapes: [TextNode, number][] } {
  const escapes: [TextNode, number][] = []
  let found = false
  const value = node.value
  for (let at = value.indexOf('{'); at >= 0; at = value.indexOf('{', at + 1)) {
    const quote = quoteBeforeValueBrace(value, at)
    if (quote === null) continue
    found = true
    if (quote.brace) escapes.push([node, quote.at])
  }
  return { found, escapes }
}

/** Each scan stops at the next brace or quote, so brace-run work stays linear. */
function quoteBeforeValueBrace(value: string, brace: number): { at: number; brace: boolean } | null {
  let at = brace + 1
  const keyStart = at
  while (at < value.length && !' \t={"'.includes(value[at] ?? '')) at++
  if (!isKey(value.slice(keyStart, at))) return null
  while (value[at] === ' ' || value[at] === '\t') at++
  if (value[at] !== '=') return null
  at++
  while (value[at] === ' ' || value[at] === '\t') at++
  if (value[at] !== '"') return null
  const quote = at++
  while (at < value.length && value[at] !== '"' && value[at] !== '{') at++
  return { at: quote, brace: value[at] === '{' }
}

/** C2-W-088: one more candidate for literal bracket runs the reader cuts at C2-I-118. */
function stageBDepthCapRescue(w: Writer, group: readonly Node[], first: boolean, end: number, start: number,
  bulk: SavedGroup | null, capRuns: ReadonlyMap<TextNode, readonly number[]>): boolean {
  if (bulk === null) return false
  const saved = saveGroup(w, end)
  restoreGroup(w, bulk)
  if (!addDepthCapRunEscapes(w, capRuns)) {
    restoreGroup(w, saved)
    return false
  }
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (!stageBWithinBudget(w, group, start)) return true
  w.parsed = parseChunk(w, `${first && !w.blankFirst ? '' : '\n'}${w.lines.join('\n')}\n`)
  if (groupEqual(w, group, w.parsed.children)) {
    finishStageBLint(w, group, first && !w.blankFirst, end)
    return true
  }
  restoreGroup(w, saved)
  return false
}

/** Scan each text value once for runs that cross the inline cap. */
function depthCapRuns(group: readonly Node[]): Map<TextNode, number[]> {
  const runs = new Map<TextNode, number[]>()
  for (const node of groupNodes(group)) {
    if (node.type !== 'text') continue
    const offsets = depthCapRunOffsets(node.value)
    if (offsets.length > 0) runs.set(node, offsets)
  }
  return runs
}

/** Merge the new and existing offsets in their source order. */
function addDepthCapRunEscapes(w: Pick<Writer, 'escapes'>, capRuns: ReadonlyMap<TextNode, readonly number[]>): boolean {
  let changed = false
  for (const [node, offsets] of capRuns) {
    const old = w.escapes.get(node) ?? []
    const merged = mergeEscapeOffsets(old, offsets)
    if (merged.length === old.length) continue
    w.escapes.set(node, merged)
    changed = true
  }
  return changed
}

/** The brackets after the first DEPTH_CAP marks of each unbroken run. */
function depthCapRunOffsets(value: string): number[] {
  const offsets: number[] = []
  for (let at = 0; at < value.length;) {
    if (value[at] !== '[') { at++; continue }
    const start = at
    while (value[at] === '[') at++
    for (let extra = start + DEPTH_CAP; extra < at; extra++) offsets.push(extra)
  }
  return offsets
}

/** Escapes inside a collapsed label would also change its reference key. */
function collapsedReferenceTexts(group: readonly Node[]): Set<TextNode> {
  const texts = new Set<TextNode>()
  const pending = group.map((node) => ({ node, label: false }))
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const { node, label } = item
    if (node.type === 'text') {
      if (label) texts.add(node)
      continue
    }
    const inside = label || (node.type === 'link' || node.type === 'image') &&
      (node.refForm === 'collapsed' || node.refForm === 'shortcut')
    for (const child of childNodes(node)) pending.push({ node: child, label: inside })
  }
  return texts
}

/** Use the final parse to report every inline sibling that collapsed into text. */
function reportStageBLosses(w: Writer, group: readonly Node[], bare: Check, verified: Check, lossStart: number): void {
  for (const node of group) refuseLeafLines(w, node, 0)
  const survivingBreaks = firstOfRepeatedBreaks(group)
  reportCollapsedInlines(w, group, w.parsed?.children ?? [], survivingBreaks)
  const losses = narrowStageBLosses(w, group, (verified.losses.length > 0 ? verified.losses : bare.losses)
    .filter(([node]) => !survivingBreaks.has(node)))
  for (const [node, field] of losses) lose(w, node, field)
  reportBacktickLosses(w, group, w.parsed?.children ?? [])
  if (losses.length === 0 && w.losses.entries.length === lossStart) reportUnread(w, group)
}

/** A joined backtick run can absorb several code, math and raw siblings in one parse. */
function reportBacktickLosses(w: RepairWriter, expected: readonly Node[], actual: readonly Node[]): void {
  const pending: [Node, Node][] = []
  for (let at = 0; at < Math.min(expected.length, actual.length); at++) {
    const tree = expected[at]
    const read = actual[at]
    if (tree !== undefined && read !== undefined) pending.push([tree, read])
  }
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [tree, read] = pair
    if (tree.type !== read.type) continue
    const slots = new Map<string, readonly Node[]>()
    forEachSlot(read, (children, path) => { slots.set(path, children) })
    forEachSlot(tree, (children, path) => {
      const readChildren = slots.get(path) ?? []
      reportBacktickSlot(w, children, readChildren)
      for (let at = 0; at < Math.min(children.length, readChildren.length); at++) {
        const tree = children[at]
        const read = readChildren[at]
        if (tree !== undefined && read !== undefined) pending.push([tree, read])
      }
    })
  }
}

/** A joined run may skip spans before a later span of the same kind survives. */
function reportBacktickSlot(w: RepairWriter, expected: readonly Node[], actual: readonly Node[]): void {
  const spans = expected.filter(isBacktickSpan)
  if (spans.length < 2) return
  let at = 0
  for (const read of actual.filter(isBacktickSpan)) {
    let match = at
    while (match < spans.length && spans[match]?.type !== read.type) match++
    if (match === spans.length) continue
    for (; at < match; at++) {
      const span = spans[at]
      if (span !== undefined && !w.lost.has(span)) lose(w, span, null)
    }
    at++
  }
}

type BacktickSpan = Extract<Node, { type: 'code' | 'math' | 'raw_inline' | 'literal_inline' }>

function isBacktickSpan(node: Node): node is BacktickSpan {
  return (node.type === 'code' || node.type === 'math' || node.type === 'raw_inline' || node.type === 'literal_inline') &&
    'value' in node && typeof node.value === 'string'
}

/** A child loss is reported at that child rather than at its wrapper. */
function narrowStageBLosses(w: Pick<Writer, 'lost'>,
  group: readonly Node[], losses: readonly [Node, string | null][]): [Node, string | null][] {
  const parents = new Map<Node, Node>()
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    for (const child of childNodes(node)) {
      parents.set(child, node)
      pending.push(child)
    }
  }
  const wrappers = new Set<Node>()
  for (const node of [...losses.map(([item]) => item), ...w.lost]) {
    for (let parent = parents.get(node); parent !== undefined; parent = parents.get(parent)) wrappers.add(parent)
  }
  return losses.filter(([node, field]) => field !== null || !wrappers.has(node))
}

/** An earlier break of a consecutive run keeps its line; only the later breaks vanish on readback. */
function firstOfRepeatedBreaks(group: readonly Node[]): Set<Node> {
  const found = new Set<Node>()
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    forEachSlot(node, (children) => {
      for (let at = 0; at + 1 < children.length; at++) {
        if (isBreak(children[at]) && isBreak(children[at + 1]) && (at === 0 || !isBreak(children[at - 1]))) {
          const child = children[at]
          if (child !== undefined) found.add(child)
        }
      }
      pending.push(...children)
    })
  }
  return found
}

/** A final parse that turns several inline siblings into one text node loses each structured sibling. */
function reportCollapsedInlines(w: RepairWriter, expected: readonly Node[], actual: readonly Node[],
  survivingBreaks: ReadonlySet<Node>): void {
  const pending: [Node, Node][] = []
  for (let at = 0; at < Math.min(expected.length, actual.length); at++) {
    const tree = expected[at]
    const read = actual[at]
    if (tree !== undefined && read !== undefined) pending.push([tree, read])
  }
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [tree, read] = pair
    if (tree.type !== read.type) continue
    const slots = new Map<string, readonly Node[]>()
    forEachSlot(read, (children, path) => { slots.set(path, children) })
    forEachSlot(tree, (children, path) => {
      const readChildren = slots.get(path) ?? []
      if (children.length > 1 && readChildren.length === 1 && readChildren[0]?.type === 'text') {
        reportCollapsedSlot(w, tree, children, survivingBreaks)
      } else {
        for (let at = 0; at < Math.min(children.length, readChildren.length); at++) {
          const tree = children[at]
          const read = readChildren[at]
          if (tree !== undefined && read !== undefined) pending.push([tree, read])
        }
      }
    })
  }
}

/** A single parsed text can hide nodes or incompatible fields of adjacent text. */
function reportCollapsedSlot(w: RepairWriter, owner: Node,
  children: readonly Node[], survivingBreaks: ReadonlySet<Node>): void {
  if (children.every((child) => child.type === 'text') && children.some(hasTextFields)) {
    const leading = children[0]
    if (leading?.type === 'text' && leading.value.length > 0 && leading.value.trim() === '' &&
      children.slice(1).some(hasTextFields)) {
      lose(w, leading, 'value')
      for (const child of children.slice(1)) if (hasTextFields(child)) lose(w, child, '')
      return
    }
    lose(w, owner, null)
    return
  }
  const collapsed = children.filter((child) => child.type !== 'text' && !survivingBreaks.has(child))
  if (collapsed.length <= 1 && collapsed[0]?.type !== 'comment') return
  for (const child of collapsed) lose(w, child, null)
}

/** Adjacent text with incompatible fields coalesces to one node on readback. */
function hasTextFields(node: Node): boolean {
  return node.type === 'text' && Object.keys(node).some((key) =>
    key !== 'type' && key !== 'value' && key !== 'pos' && key !== 'segments')
}

/** Case eight moves the escape from a link's leading caret to the early closer of the text note. */
function dropCaseEightCaret(w: Pick<Writer, 'caseEightLinks' | 'escapes'>): void {
  for (const link of w.caseEightLinks) {
    if (link.type !== 'link') continue
    const text = link.children[0]
    if (text?.type !== 'text') continue
    const placed = w.escapes.get(text)
    if (placed?.includes(0)) w.escapes.set(text, placed.filter((at) => at !== 0))
  }
}

/** C2-W-146 runs after the escape candidate and keeps a lint escape only when the tree still reads back. */
function finishStageBLint(w: Writer, group: readonly Node[], first: boolean, end: number): void {
  // Neither lint rule can request an escape when its marks are absent from the spelling.
  // Test the already-written lines before walking every inline slot again.
  const marks = w.lines.join('\n')
  // A sole table's unescaped |= head mark is syntax, not a text pair opener.
  const table = group.length === 1 && group[0]?.type === 'table'
  const pairMark = table ? /[~_]|\*\*|(?:^|[^|])=/.test(marks) || marks.includes('\\|=') : /[~_=]|\*\*/.test(marks)
  const hasCaret = marks.includes('^')
  if (!pairMark && !hasCaret) return
  const caret = hasCaret ? caretLineEscapes(group) : new Map<TextNode, number[]>()
  const pairMarks = pairMark && group.some(hasMarksBelow)
  for (let round = 0; round < MAX_PAIR_ROUNDS; round++) {
    const asked = pairMarks ? pairEscapes(group, w.escapes) : new Map<TextNode, number[]>()
    if (round === 0) addMissingCaretEscapes(w, caret, asked)
    if (asked.size === 0) return
    const saved = saveGroup(w, end)
    addAsked(w, asked)
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (readsBack(w, group, first)) continue
    restoreGroup(w, saved)
    return
  }
}

/** Merge only caret escapes the candidate has not already placed. */
function addMissingCaretEscapes(w: Pick<Writer, 'escapes'>, caret: ReadonlyMap<TextNode, readonly number[]>, asked: Asked): void {
  for (const [node, offsets] of caret) {
    const missing = offsets.filter((at) => !(w.escapes.get(node) ?? []).includes(at))
    if (missing.length > 0) asked.set(node, [...(asked.get(node) ?? []), ...missing])
  }
}
