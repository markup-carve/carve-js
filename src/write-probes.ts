// Bounded probes of written inline content during writer repair.
// The escaping test of the writer (C2-W-088 to C2-W-091): the written blocks are parsed again
// and compared with the tree they were written from. Where the parse reads a construct that the
// tree does not hold, the opener of that construct takes a backslash; where a construct of the
// tree did not form, it takes its other spelling (C2-W-005). What neither repairs is a loss.
import { BRACKET_OPEN } from './write-tables.ts'
import { childNodes, writtenInlines, isBreak, type Node, type ParagraphNode, type TextNode } from './ast.ts'
import { writeInlines } from './write-inline.ts'
import type { Writer } from './write-state.ts'
import { openersBefore } from './write-bracket-chain.ts'
import { escapeKinds, escapePartnerClosers } from './write-kinds.ts'
import { parseChunk, exhausted, unrepeatable } from './write-readback.ts'

import { type Check, createCheck } from './write-check-state.ts'

import { escapeAt } from './write-compare-values.ts'

import { escapeUnclosedOpeners, contentFlags, CLOSING_MARKS } from './write-check-openers.ts'

import {
  compareInlines, extendChains, unformable, readsBracketConstruct, mayCross, closerOf, MAX_ACROSS,
  outerInlines, aroundMarks, reportOpeners,
} from './write-check.ts'
import { withLinkSpellings } from './write-link-spellings.ts'
import { LostNodes } from './write-lost-nodes.ts'
import { textsBelow } from './write-text-nodes.ts'

// The rounds of one probe: past it, the step runs again in the next round of the writer.
export const MAX_PROBE_ROUNDS = 32

export type Takes = (node: TextNode, at: number) => boolean

/**
 * The writer of a probe of the inlines `expected`: its own attempts, losses and escapes, so that what
 * it finds stays out of this round until it is taken over. Only the escapes of the probed text nodes
 * are read, so only those are copied.
 */
export function probeWriter(c: Check, expected: readonly Node[]): Writer {
  const escapes = new Map<TextNode, number[]>()
  for (const text of expected.flatMap((node) => (node.type === 'text' ? [node] : textsBelow(node)))) {
    const own = c.w.escapes.get(text)
    if (own !== undefined) escapes.set(text, [...own])
  }
  return { ...c.w, escapes, attempts: new Map(), losses: { entries: [], nodes: [] }, lost: new LostNodes(c.w.lost), linkSpellings: null,
    lostKeys: new Map(c.w.lostKeys) }
}

/** Where a probe is made, which fixes the escapes it may take over: the content of a node, or the content across its closer. */
export type ProbeSite = 'content' | 'across'

/**
 * C2-W-088 on the inlines `expected` of `e` written and parsed on their own: while the parse holds a
 * construct that the tree does not, the opener of the leftmost one takes the backslash and they are
 * parsed again. The escapes that `takes` accepts go to `c` as escapes of this round. Null where the
 * inlines do not read as one paragraph, which tells nothing; otherwise whether an escape was asked for.
 * The comparison inside a probe probes the next level of nesting, so a probe is made once for each
 * state it reads (`probeKey`) and replayed after; without that, its cost grows with 3 to the power of the depth.
 */
export function probeEscapes(c: Check, e: Node, expected: readonly Node[], flags: number, site: ProbeSite, takes: Takes): boolean | null {
  const key = probeKey(c, e, expected, flags, site)
  const known = c.w.probes.get(key)
  if (known !== undefined) {
    for (const [node, at] of known.taken) escapeAt(c, node, at)
    for (const escape of known.leads ?? []) markLead(c, escape)
    return known.found
  }
  const before = c.escapes.length
  const charged = c.w.pass?.charges.length ?? 0
  const skipped = c.w.pass === null ? null : [...c.w.pass.skipped]
  const found = runProbe(c, e, expected, flags, takes)
  const taken = c.escapes.slice(before)
  // A probe cut short by the limit is not kept: its group is refused (C2-W-133).
  if (!exhausted(c.w)) {
    c.w.probes.set(key, { found, taken, leads: taken.filter((escape) => c.leadTrials.has(escape)) })
    // A pass that stands in for this one finds the probe kept, so it makes none of its parses.
    if (c.w.pass !== null) {
      c.w.pass.charges.length = charged
      if (skipped !== null) c.w.pass.skipped = [skipped[0]!, skipped[1]!]
    }
  }
  return found
}

export function runProbe(c: Check, e: Node, expected: readonly Node[], flags: number, takes: Takes): boolean | null {
  const w = probeWriter(c, expected)
  let found = false
  let chains: [TextNode, number][][] = []
  for (let round = 0; round < MAX_PROBE_ROUNDS; round++) {
    // C2-W-133: past the repair limit the group is refused after this round, so nothing more is probed.
    if (exhausted(c.w)) return found
    const step = { pure: false }
    const taken = probeRound(c, w, e, expected, flags, takes, step)
    // A first parse that is no paragraph, or that differs where no escape helps, as a content that starts with a
    // line break, tells nothing.
    if (taken === null) return round === 0 ? null : found
    if (taken.length === 0) return found
    found = true
    addProbeEscapes(w, taken)
    const only = step.pure ? taken[0] : undefined
    const next = advanceProbeChain(c, w, e, expected, flags, takes, only, chains, MAX_PROBE_ROUNDS - round - 1)
    round += next.skipped
    chains = next.chains
  }
  return found
}

/** One copy and one sort per node and round, so several escapes on one node stay linear. */
export function addProbeEscapes(w: Pick<Writer, 'escapes'>, taken: readonly [TextNode, number][]): void {
  const added = new Map<TextNode, number[]>()
  for (const [node, at] of taken) {
    const list = added.get(node) ?? [...(w.escapes.get(node) ?? [])]
    list.push(at)
    added.set(node, list)
  }
  for (const [node, list] of added) w.escapes.set(node, list.sort((x, y) => x - y))
}

export function advanceProbeChain(c: Check, w: Writer, e: Node, expected: readonly Node[], flags: number, takes: Takes,
  only: [TextNode, number] | undefined, chains: [TextNode, number][][], remaining: number):
  { chains: [TextNode, number][][], skipped: number } {
  if (only === undefined || only[0].value[only[1]] !== BRACKET_OPEN) return { chains: [], skipped: 0 }
  const following = chains.find((chain) => chain[0]?.[0] === only[0] && chain[0]?.[1] === only[1])
  if (following !== undefined) {
    const candidates = following === chains[0] ? openersBefore(w, expected, only) : forwardProbeOpeners(w, expected, only)
    const skipped = batchProbeBrackets(c, w, e, expected, flags, takes, candidates, remaining)
    if (skipped > 0) return { chains: [], skipped }
  }
  return { chains: [openersBefore(w, expected, only), forwardProbeOpeners(w, expected, only)], skipped: 0 }
}

/** Test a chain batch in an isolated probe before charging and taking its escapes. */
export function batchProbeBrackets(c: Check, w: Writer, e: Node, expected: readonly Node[], flags: number, takes: Takes,
  candidates: readonly [TextNode, number][], remaining: number): number {
  if (remaining < 3 || c.leadTrials.size > 0 || expected.some((node) => node.type !== 'text' && node.type !== 'code')) return 0
  for (let size = Math.min(remaining - 1, candidates.length - 1); size >= 2; size >>= 1) {
    const attempt = trialProbeBatch(c, w, expected, flags, candidates, size)
    if (attempt === null || c.w.work.chars + attempt.charged > c.w.work.limit) continue
    const checked = { pure: false }
    const next = probeRound(attempt.trial, attempt.probe, e, expected, flags, takes, checked)
    const target = candidates[size]!
    if (!checked.pure || next?.length !== 1 || next[0]![0] !== target[0] || next[0]![1] !== target[1] ||
      attempt.trial.leadTrials.size !== c.leadTrials.size) continue
    for (const [node, offset] of candidates.slice(0, size + 1)) {
      escapeAt(c, node, offset)
      addProbeEscape(w, node, offset)
    }
    c.w.parses += size + 1
    c.w.work.chars += attempt.charged
    unrepeatable(c.w)
    if (c.w.pass !== null) {
      c.w.pass.skipped[0] += size + 1
      c.w.pass.skipped[1] += attempt.charged
    }

    return size + 1
  }
  return 0
}

/** The candidate source of each skipped round is written without using the real writer's readback stores. */
export function trialProbeBatch(c: Check, w: Pick<Writer, 'escapes'>, expected: readonly Node[], flags: number,
  candidates: readonly [TextNode, number][], size: number): { trial: Check, probe: Writer, charged: number } | null {
  const parent = isolatedProbeWriter(c.w)
  const probe = probeWriter({ ...c, w: parent }, expected)
  probe.escapes = new Map([...w.escapes].map(([node, offsets]) => [node, [...offsets]]))
  const trial: Check = { ...c, w: parent, escapes: [...c.escapes],
    marks: new Map([...c.marks].map(([node, offsets]) => [node, new Map(offsets)])),
    leadTrials: new Set(c.leadTrials) }
  if (candidates.slice(0, size).every(([node, offset]) => node.value === BRACKET_OPEN && offset === 0)) {
    const charged = fastProbeCharge(c, expected, flags, candidates, size, trial, probe)
    if (charged !== undefined) return charged === null ? null : { trial, probe, charged }
  }
  let charged = 0
  for (let at = 0; at <= size; at++) {
    const source = `${writeInlines(probe, expected, flags)}\n`
    if (source.length <= 8192 && c.w.parseCache.trees.has(source)) return null
    charged += source.length
    if (at === size) break
    const [node, offset] = candidates[at]!
    if (!escapeAt(trial, node, offset)) return null
    addProbeEscape(probe, node, offset)
  }
  return { trial, probe, charged }
}

/** The lengths of one-character bracket escapes form an arithmetic sequence. Undefined calls for the ordinary count. */
export function fastProbeCharge(c: Check, expected: readonly Node[], flags: number,
  candidates: readonly [TextNode, number][], size: number, trial: Check, probe: Writer): number | null | undefined {
  const first = `${writeInlines(probe, expected, flags)}\n`
  // A cached intermediate source would not have been charged by the ordinary sequence.
  if ([...c.w.parseCache.trees.keys()].some((source) =>
    source.length >= first.length && source.length <= first.length + size)) return undefined
  for (const [node, offset] of candidates.slice(0, size)) {
    if (!escapeAt(trial, node, offset)) return null
    addProbeEscape(probe, node, offset)
  }
  // The final write checks that no adjacent code span or other writer rule changed the expected length.
  if (`${writeInlines(probe, expected, flags)}\n`.length !== first.length + size) return null
  return (size + 1) * first.length + size * (size + 1) / 2
}

/** Forward bracket chains have one bare text opener between each pair of verbatim code nodes. */
export function forwardProbeOpeners(w: Pick<Writer, 'escapes'>,
  expected: readonly Node[], [node]: [TextNode, number]): [TextNode, number][] {
  const from = expected.indexOf(node)
  if (from < 0 || node.value !== BRACKET_OPEN) return []
  const openers: [TextNode, number][] = []
  for (let at = from + 1; at < expected.length; at++) {
    const next = expected[at]!
    if (next.type === 'code') continue
    if (next.type !== 'text' || next.value !== BRACKET_OPEN) break
    if (!(w.escapes.get(next) ?? []).includes(0)) openers.push([next, 0])
  }
  return openers
}

/** A trial may use the writer's fixed options, but none of its mutable readback stores. */
export function isolatedProbeWriter(w: Writer): Writer {
  return { ...w, work: { ...w.work, limit: Infinity, log: null }, parses: 0, pass: null,
    parseCache: { trees: new Map(), version: 0, treeChars: 0, recent: [], ahead: null,
      kept: { parsed: new Map(), bare: new Map(), chars: 0 } },
    probes: new Map(w.probes), nodeIds: new Map(w.nodeIds), standIns: new Map(w.standIns),
    collapsedLabels: new Map(w.collapsedLabels), labelReads: new Map(w.labelReads), linkSpellings: null }
}

export function addProbeEscape(w: Pick<Writer, 'escapes'>, node: TextNode, at: number): void {
  const offsets = w.escapes.get(node) ?? []
  w.escapes.set(node, [...offsets, at].sort((a, b) => a - b))
}

/** One round of a probe: the escapes it takes over into `c`, or null where its parse tells nothing. */
export function probeRound(c: Check, w: Writer, e: Node, expected: readonly Node[], flags: number, takes: Takes,
  step?: { pure: boolean }): [TextNode, number][] | null {
  return withLinkSpellings(w, c.w.linkSpellings, () => compareProbe(c, w, e, expected, flags, takes, step))
}

function compareProbe(c: Check, w: Writer, e: Node, expected: readonly Node[], flags: number, takes: Takes,
  step?: { pure: boolean }): [TextNode, number][] | null {
  const source = `${writeInlines(w, expected, flags)}\n`
  const parsed = parseChunk(c.w, source).children
  const block = parsed[0]
  if (parsed.length !== 1 || block?.type !== 'paragraph') return null
  const probe = createContentProbe(c, w, e, flags, source)
  compareInlines(probe, expected, block.children, e)
  closeProbeNote(probe)
  // C2-W-088: a probe round escapes every opener of each kind its parse reports in the probed leaf block, as a round
  // of the group does; where that loses a node, the group runs again without kinds (CC-1633), and so do its probes.
  // A closer that ended a node early is no reported construct: its backslash is C2-W-125's and gives no kind (CC-1568).
  probeKinds(w, probe, expected)
  extendChains(probe)
  const taken = probe.escapes.filter(([node, at]) => takes(node, at) && escapeAt(c, node, at))
  for (const escape of probe.leadTrials) if (taken.includes(escape)) markLead(c, escape)
  if (step !== undefined) step.pure = pureProbeStep(c, probe, taken)
  return taken.length === 0 && probe.losses.length > 0 ? null : taken
}

export function createContentProbe(c: Check, w: Writer, e: Node, flags: number, source: string): Check {
  const probe = createCheck(w)
  probe.formsAround = c.formsAround || !unformable(e, c.flags) || c.around.some(([list, at, around]) => !unformable(list[at]!, around))
  probe.flags = flags
  probe.source = source
  if (e.type === 'inline_footnote' && !readsBracketConstruct(c, e)) probe.note = e
  return probe
}

/** C2-W-125, case five: lone note brackets stay open in context that the probe does not read. */
export function closeProbeNote(probe: Check): void {
  if (probe.note === null) return
  const before = probe.escapes.length
  escapeUnclosedOpeners(probe, probe.note)
  for (const escape of probe.escapes.slice(before)) probe.closers.add(escape)
}

export function probeKinds(w: Pick<Writer, 'kindRounds'>, probe: Check, expected: readonly Node[]): void {
  if (!w.kindRounds) return
  const leaf: Node[] = [{ type: 'paragraph', children: expected } as ParagraphNode]
  escapeKinds(probe, leaf, new Set([...probe.closers, ...probe.readOn]))
  escapePartnerClosers(probe, leaf)
}

export function pureProbeStep(c: Check, probe: Check, taken: readonly [TextNode, number][]): boolean {
  return taken.length === 1 && probe.escapes.length === 1 && probe.forms.length === 0 &&
    probe.retracted.length === 0 && probe.trials.length === 0 && probe.losses.length === 0 && !probe.misaligned &&
    probe.constructs.size === 1 && c.leadTrials.size === 0
}

/** Marks the escape `[node, at]` that `c` holds as a content-start trial, which the round tests in its context. */
export function markLead(c: Check, [node, at]: [TextNode, number]): void {
  const own = c.escapes.find((escape) => escape[0] === node && escape[1] === at)
  if (own !== undefined) c.leadTrials.add(own)
}

/** The id of `node` for the keys of the probes: one per node object. */
export function nodeIdOf(w: Pick<Writer, 'nodeIds'>, node: Node): number {
  const known = w.nodeIds.get(node)
  if (known !== undefined) return known
  const id = w.nodeIds.size
  w.nodeIds.set(node, id)
  return id
}

/**
 * The text `value` that stands in a probe for markup beside `anchor`, as the word before a content. A probe below
 * may escape it, so a probe made again must see the same node, or its result names a node no longer written.
 */
export function standIn(w: Pick<Writer, 'standIns'>, anchor: Node, role: string, value: string): TextNode {
  const roles = w.standIns.get(anchor) ?? new Map<string, TextNode>()
  w.standIns.set(anchor, roles)
  const name = `${role} ${value}`
  const known = roles.get(name)
  if (known !== undefined) return known
  const node: TextNode = { type: 'text', value }
  roles.set(name, node)
  return node
}

/**
 * The state a probe reads, as a key: the site, the flags, the probed node and its state, the inlines,
 * and of each node below them what the writer and `c` hold for it. The rest of what the writer reads is fixed for one write.
 */
export function probeKey(c: Check, e: Node, expected: readonly Node[], flags: number, site: ProbeSite): string {
  const w = c.w
  // The comparison reads the form of `e` itself where its content ends early (`closedEarly`).
  const parts: (ProbeSite | number | boolean | ProbeState | null)[] = [site, flags, w.kindRounds, nodeIdOf(w, e), nodeState(c, e)]
  for (const node of expected) parts.push(nodeIdOf(w, node))
  const pending = [...expected]
  for (;;) {
    const node = pending.pop()
    if (node === undefined) break
    for (const child of writtenInlines(node)) pending.push(child)
    const state = nodeState(c, node)
    if (state !== null) parts.push(nodeIdOf(w, node), state)
  }
  return JSON.stringify(parts)
}

/** What the writer and the comparison `c` hold for `node`, or null where it holds nothing. */
type ProbeState = [number[] | undefined, [number, boolean][] | undefined, number | undefined, readonly string[] | undefined, boolean]

export function nodeState(c: Check, node: Node): ProbeState | null {
  const w = c.w
  const escapes = node.type === 'text' ? w.escapes.get(node) : undefined
  const marks = node.type === 'text' ? c.marks.get(node) : undefined
  const form = w.forms.get(node)
  const keys = w.lostKeys.get(node)
  const lost = w.lost.has(node)
  if (escapes === undefined && marks === undefined && form === undefined && keys === undefined && !lost) return null
  return [escapes, marks === undefined ? undefined : [...marks], form, keys, lost]
}

/**
 * C2-W-088: the content of `e`, written and parsed on its own, holds a construct that the tree
 * does not, such as a code span that runs on over the closing mark of `e`. The opener of the
 * leftmost one takes the backslash, then that of the next. A content that does not read as one
 * paragraph tells nothing.
 */
export function escapeContentConstruct(c: Check, e: Node): boolean {
  if (!('children' in e) || e.children.length === 0) return false
  // A content that opens a block on its own line is read again behind a word, which opens none, and
  // then with its line breaks as spaces, so that no later line opens one either.
  const word: Node = standIn(c.w, e, 'word', 'x')
  const flat = e.children.map((node): Node => (node.type === 'soft_break' ? standIn(c.w, node, 'space', ' ') : node))
  // A content that starts with a line break reads as a paragraph only behind the word.
  const variants = isBreak(e.children[0]) ? [[word, ...e.children], [word, ...flat]] : [e.children, [word, ...e.children], [word, ...flat]]
  for (const expected of variants) {
    const found = probeEscapes(c, e, expected, contentFlags(c, e), 'content', () => true)
    if (found !== null) return found
  }
  return false
}

/**
 * C2-W-088: a construct that opens in the content of the paired node `es[i]` and runs on over its
 * closing mark into the inlines behind it, as `^[` in emphasis before a `]` behind it, keeps the
 * node from forming. The content, the closing mark as text and the inlines behind it are probed together.
 */
export function escapeAcrossCloser(c: Check, es: readonly Node[], i: number): boolean {
  const e = es[i]!
  const flags = contentFlags(c, e)
  const suffix = mayCross(c, e, flags) ? closerOf(c.w, e, c.flags) : null
  if (suffix === null) return false
  let end = i + 1
  // A label or a bracket pair can run on over a line break (C2-I-076).
  while (end < es.length && end - i <= MAX_ACROSS) end++
  const outer = end === es.length ? outerInlines(c, end - i) : []
  const closer: Node = standIn(c.w, e, 'closer', suffix)
  const word: Node = standIn(c.w, e, 'word', 'x')
  const behind = new Set(outer.flatMap((node) => (node.type === 'text' ? [node] : textsBelow(node))))
  const inlines = [...childNodes(e), closer, ...es.slice(i + 1, end), ...outer]
  // The stand-ins for markup take no escape, and neither does a mark of the node in its content,
  // which asks for the braced form instead (C2-W-069).
  const mark = CLOSING_MARKS.get(e.type)
  const own = new Set(textsBelow(e, writtenInlines))
  // Behind the closers around it, the stand-ins read as text, not as the closers they are, so what stands there takes none.
  // A mark of the node behind it would pair with the stand-in of its closer, and one of a paired node around it asks for
  // the braced form of that node.
  const marks = outer.length > 0 ? aroundMarks(c, mark) : ''
  const takes = (node: TextNode, at: number): boolean => node !== closer && node !== word && !behind.has(node) &&
    !(own.has(node) && node.value[at] === mark) && !marks.includes(node.value[at]!)
  // Bare, a name sigil keeps its boundary; behind a word, no block opens and a leading space stays.
  const before = c.escapes.length
  // A note's content is read behind its sigil, which the probe stands in for with a mark that opens nothing.
  const sigil = e.type === 'inline_footnote' ? standIn(c.w, e, 'sigil', ';') : null
  const found = sigil !== null
    ? probeEscapes(c, e, [sigil, ...inlines], flags, 'across', (node, at) => node !== sigil && takes(node, at)) === true
    : probeEscapes(c, e, inlines, flags, 'across', takes) === true ||
    probeEscapes(c, e, [word, ...inlines], flags, 'across', takes) === true
  if (found && outer.length > 0) reportOpeners(c, before)
  return found
}
