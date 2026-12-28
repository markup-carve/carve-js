// C2-W-125, case six: signs of smart punctuation whose source the text behind them joins.
import { pushAll } from './arrays.ts'
import { forEachSlot, type Node, type NodeOfType, type TextNode } from './ast.ts'
import { inlineContent } from './ast-blocks.ts'
import { ARROW_MAX_BARS } from './inline-tables.ts'
import type { Check } from './write-check-state.ts'
import { isEscaped } from './write-compare-values.ts'
import { chargeText } from './write-readback.ts'
import { EM_DASH, EN_DASH } from './write-tables.ts'

/** The longest run of characters behind a sign that can change how the sign reads. */
const SMART_RUN_TAIL = /^[<>=!+-]{1,5}/

/** How many bars of a text decide how the run of the sign behind it reads: one more than an arrow has (C2-I-115). */
const DECIDING_BARS = ARROW_MAX_BARS + 1

/** One hyphen run, or one other sign, and whether the reader takes the text behind it into it. */
export interface SignRun { nodes: readonly Node[], first: number, last: number, joins: boolean }

export function isDash(node: Node | undefined): node is NodeOfType['smart_punctuation'] & { source: typeof EN_DASH | typeof EM_DASH } {
  return node?.type === 'smart_punctuation' && (node.source === EN_DASH || node.source === EM_DASH)
}

function signSource(node: Node | undefined): string {
  return node?.type === 'smart_punctuation' ? node.source : ''
}

function textBehind(es: readonly Node[], at: number): string {
  const node = es[at]
  return node?.type === 'text' ? node.value : ''
}

/** The run of the sign `es[i]`. Each dash of a run asks for it, so the last one is kept. */
function signRun(c: Check, es: readonly Node[], i: number): SignRun {
  const known = c.signRun
  if (known?.nodes === es && known.first <= i && i <= known.last) return known
  let [first, last] = [i, i]
  while (isDash(es[first]) && isDash(es[first - 1])) first--
  while (isDash(es[last]) && isDash(es[last + 1])) last++
  const tail = tailBehind(es, last + 1)
  const run = { nodes: es, first, last, joins: tail !== '' && tailJoins(c, es.slice(first, last + 1).map(signSource), tail) }
  c.signRun = run
  return run
}

/** The characters behind a sign that can change how it reads, across the hyphen run behind the first of them. */
function tailBehind(es: readonly Node[], from: number): string {
  const text = textBehind(es, from)
  let tail = SMART_RUN_TAIL.exec(text)?.[0] ?? ''
  if (tail === '' || tail !== text) return tail
  let at = from + 1
  for (; isDash(es[at]); at++) tail += signSource(es[at])
  return tail + (SMART_RUN_TAIL.exec(signSource(es[at]) || textBehind(es, at))?.[0] ?? '')
}

function tailJoins(c: Check, signs: readonly string[], tail: string): boolean {
  const source = signs.join('') + tail
  chargeText(c.w.work, source.length)
  const [start, behind] = inlineContent(source)
  if (start?.type !== 'text') return false
  // C2-W-088: a sign behind the plus or behind the whole source is reported and escaped as such.
  return behind === undefined || start.value !== '+' && start.value !== signs.join('')
}

/** Whether an earlier sign of the run of `es[i]` already took the backslash of case six. */
export function settledRun(c: Check, es: readonly Node[], i: number): boolean {
  const before = es[i - 1]
  // The backslash of an earlier sign restores the arrow behind the joined text as well.
  if (joinedRunEnd(c, es, i) === null && before?.type === 'text' && isEscaped(c, before, 0) && joinedRunEnd(c, es, i - 2) === i - 2 &&
    SMART_RUN_TAIL.exec(before.value)?.[0] === before.value) return true
  const end = joinedRunEnd(c, es, i)
  const next = end === null ? undefined : es[end + 1]
  return next?.type === 'text' && isEscaped(c, next, 0)
}

/** The last sign of the run of `es[i]` where the reader takes the text behind an arrow, a comparison, a dash or a plus-minus sign in. */
export function joinedRunEnd(c: Check, es: readonly Node[], i: number): number | null {
  if (es[i]?.type !== 'smart_punctuation') return null
  const run = signRun(c, es, i)
  return run.joins ? run.last : null
}

/**
 * C2-W-090: the last character of each text below `nodes` that joins the sign behind it to a run longer than an arrow,
 * which stays text (C2-I-115). Such a run is no construct, so no parse of it reports an opener.
 */
export function signHeadRepairs(work: Check['w']['work'], nodes: readonly Node[]): [TextNode, number][] {
  return joinedTexts(nodes, (text, signs) => joinsRun(work, text, signs.source) ? [[text, text.value.length - 1]] : [])
}

/**
 * The same where only the text behind the sign makes the run that long, as in `---->`: both texts take a backslash. A group
 * that keeps a loss needs them, as no other repair asks for the first one.
 */
export function signTailRepairs(work: Check['w']['work'], nodes: readonly Node[]): [TextNode, number][] {
  return joinedTexts(nodes, (text, signs) => {
    const tail = tailBehind(signs.nodes, signs.end)
    const behind = signs.nodes[signs.end]
    if (tail === '' || behind?.type !== 'text') return []
    if (joinsRun(work, text, signs.source) || !joinsRun(work, text, signs.source + tail)) return []
    return [[text, text.value.length - 1], [behind, 0]]
  })
}

/** The signs behind a text: their source and the place behind the last one in `nodes`. */
interface SignsBehind { source: string, nodes: readonly Node[], end: number }

function joinedTexts(nodes: readonly Node[], repair: (text: TextNode, signs: SignsBehind) => [TextNode, number][]): [TextNode, number][] {
  const repairs: [TextNode, number][] = []
  for (const node of nodes) {
    forEachSlot(node, (children) => {
      for (const [at, child] of children.entries()) {
        if (child.type === 'text' && signSource(children[at + 1]) !== '') pushAll(repairs, repair(child, signsBehind(children, at + 1)))
      }
    })
  }
  return repairs
}

function signsBehind(nodes: readonly Node[], from: number): SignsBehind {
  let end = from + 1
  if (isDash(nodes[from])) while (isDash(nodes[end])) end++
  return { source: nodes.slice(from, end).map(signSource).join(''), nodes, end }
}

/** The end of `text` that the run of the sign behind it takes in, without the bars of a long run that decide nothing. */
function signRunHead(text: string): string {
  const bar = text.at(-1)
  let from = text.length
  if (bar === '-' || bar === '=') while (text[from - 1] === bar) from--
  const angle = text[from - 1] === '<' ? '<' : ''
  return angle + text.slice(Math.max(from, text.length - DECIDING_BARS))
}

function joinsRun(work: Check['w']['work'], text: TextNode, source: string): boolean {
  const head = signRunHead(text.value)
  if (head === '') return false
  chargeText(work, head.length + source.length)
  const [start] = inlineContent(head + source)
  return start?.type === 'text' && start.value.length > head.length
}
