// C2-W-088: the rounds of a kind rescue that walk over literal braces, brackets or closers, read off the rounds before.
import { pushReversed } from './arrays.ts'
import { INLINES } from './ast-validate-schema.ts'
import { forEachSlot, isBreak, type Node, type TextNode } from './ast.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import type { Check } from './write-check-state.ts'
import { firstFrom } from './write-inline-text.ts'
import type { Writer } from './write-state.ts'
import { BRACKET_CLOSE, BRACKET_OPEN, OPEN_BRACE } from './write-tables.ts'
import { textsBelow } from './write-text-nodes.ts'

export type Escape = [TextNode, number]
/** The escapes of one phase of a walk, each list in the order the rounds ask for them. */
export type Phase = readonly (readonly Escape[])[]
export interface Walk {
  /** Round `k` takes the next escape of each list of phase `k % phases.length`. */
  phases: readonly Phase[]
  /** The rounds that may be taken at once. */
  rounds: number
}

/** The most rounds after which a walk may ask for the next character of the same list. */
const MAX_PERIOD = 4
/**
 * The fewest rounds a jump takes: two to place and the one its parse has to ask for. A shorter one saves no parse and
 * hides from the walk what the rounds have in common.
 */
export const LEAST_ROUNDS = 3
/** The rounds in a row that have to ask for content braces of the same nodes. */
const BRACE_ROUNDS = 3
/** Room for the brackets of the nodes around a nest, which take entries of the reader's stack too. */
const CAP_MARGIN = 4
const WORDS = /[\p{L}\p{N}]+(?: +[\p{L}\p{N}]+)*/gu
const INLINE_TYPES: ReadonlySet<string> = new Set(INLINES)
/** The marks of nodes in the text of a line come from the private use area. */
const FIRST_MARK = 0xE000
const LINE_END = '\n'
/** More than the length of any line. */
const LINE_ROOM = 2 ** 32
const BRACKETS = /[[\]]/g

/** Where a text stands: its line, its place among the texts of that line, and its offset in the line. */
interface Place { line: number, index: number, start: number }
interface Line { value: string, texts: TextNode[], endsBlock: boolean }

/** How many starts of a walk stand in a nest, and its bare `[` from the first of them to the first `]`. */
interface Nest { starts: number, bare: number }

class Nests {
  readonly found: Nest[] = []
  private nest: Nest = { starts: 0, bare: 0 }
  private readonly w: Writer
  private readonly starts: Places

  constructor(w: Writer, starts: Places) {
    this.w = w
    this.starts = starts
  }

  read(text: TextNode): void {
    for (const { 0: bracket, index } of text.value.matchAll(BRACKETS)) {
      if (bracket === BRACKET_CLOSE) {
        this.close()
        continue
      }
      if (this.starts.has([text, index])) this.nest.starts++
      if (this.nest.starts > 0 && isBare(this.w, text, index)) this.nest.bare++
    }
  }

  close(): void {
    if (this.nest.starts > 0) this.found.push(this.nest)
    this.nest = { starts: 0, bare: 0 }
  }
}

/** The written lines of a group, each as one string with a mark at the ends of every inline node. */
class Lines {
  private readonly lines: Line[] = []
  private readonly places = new Map<TextNode, Place>()
  private readonly marks = new Map<string, string>()
  private parts: string[] = []
  private lineTexts: TextNode[] = []
  private length = 0

  constructor(group: readonly Node[]) {
    const pending: (Node | string)[] = []
    pushReversed(pending, group)
    for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
      if (item === LINE_END) this.endLine(true)
      else if (typeof item === 'string') this.append(item)
      else if (item.type === 'text') this.addText(item)
      else this.enter(item, pending)
    }
    this.endLine(true)
  }

  private enter(node: Node, pending: (Node | string)[]): void {
    const inline = INLINE_TYPES.has(node.type)
    if (!inline || isBreak(node)) this.endLine(!inline)
    const mark = this.mark(node)
    if (inline) this.append(mark)
    const inner: (Node | string)[] = []
    forEachSlot(node, (children) => {
      for (const child of children) inner.push(child)
      inner.push(inline ? mark : LINE_END)
    })
    pushReversed(pending, inner)
  }

  private mark(node: Node): string {
    const key = `${node.type} ${node.attrs === undefined}`
    const known = this.marks.get(key)
    if (known !== undefined) return known
    const mark = String.fromCharCode(FIRST_MARK + this.marks.size)
    this.marks.set(key, mark)
    return mark
  }

  private addText(node: TextNode): void {
    this.places.set(node, { line: this.lines.length, index: this.lineTexts.length, start: this.length })
    this.lineTexts.push(node)
    this.append(node.value)
  }

  private append(value: string): void {
    this.parts.push(value)
    this.length += value.length
  }

  private endLine(endsBlock: boolean): void {
    this.lines.push({ value: this.parts.join(''), texts: this.lineTexts, endsBlock })
    this.parts = []
    this.lineTexts = []
    this.length = 0
  }

  /** The nests of `[` that hold one of `starts`. */
  nests(w: Writer, starts: Places): readonly Nest[] {
    const nests = new Nests(w, starts)
    for (const line of this.lines) {
      for (const text of line.texts) nests.read(text)
      if (line.endsBlock) nests.close()
    }
    return nests.found
  }

  /** A number that grows along the text of the group. */
  position([node, at]: Escape): number {
    const place = this.places.get(node)
    return place === undefined ? at : place.line * LINE_ROOM + place.start + at
  }

  /**
   * What stands between a character and its nearest likes on the line, with words as one letter. The whole stretch
   * counts: a part missing far from the character decides what the rounds ask for too.
   */
  look([node, at]: Escape): string {
    const place = this.places.get(node)
    const value = place === undefined ? undefined : this.lines[place.line]?.value
    if (place === undefined || value === undefined) return ''
    const here = place.start + at
    const mark = value.charAt(here)
    const next = value.indexOf(mark, here + 1)
    const from = here === 0 ? 0 : value.lastIndexOf(mark, here - 1) + 1
    return `${value.slice(from, here)}\n${value.slice(here, next < 0 ? value.length : next)}`.replace(WORDS, 'a')
  }

  /** The bare places of the character at `at` behind it on its line, up to one of `stops` or a bare one of `hurdles`. */
  *behind(w: Writer, start: Escape, stops: Places, hurdles = ''): Generator<Escape> {
    const mark = markOf(start)
    for (const place of this.marked(start, mark + hurdles)) {
      const wanted = markOf(place) === mark
      if (wanted && stops.has(place)) return
      if (!isBare(w, ...place)) continue
      if (!wanted) return
      yield place
    }
  }

  /** The places behind `start` on its line that hold one of `marks`. */
  private *marked([node, at]: Escape, marks: string): Generator<Escape> {
    const place = this.places.get(node)
    const texts = place === undefined ? [] : this.lines[place.line]?.texts ?? []
    for (const [index, text] of texts.slice(place?.index ?? 0).entries()) {
      for (let next = index === 0 ? at + 1 : 0; next < text.value.length; next++) {
        if (marks.includes(text.value.charAt(next))) yield [text, next]
      }
    }
  }
}

function isBare(w: Writer, text: TextNode, at: number): boolean {
  const held = w.escapes.get(text) ?? []
  return held[firstFrom(held, at)] !== at
}

/** Offsets by text node. */
export class Places {
  private readonly offsets = new Map<TextNode, Set<number>>()

  constructor(escapes: Iterable<Escape>) {
    for (const escape of escapes) this.add(escape)
  }

  /** False where the place is there already. */
  add([node, at]: Escape): boolean {
    const known = this.offsets.get(node) ?? new Set<number>()
    if (known.has(at)) return false
    this.offsets.set(node, known.add(at))
    return true
  }

  get empty(): boolean {
    return this.offsets.size === 0
  }

  has([node, at]: Escape): boolean {
    return this.offsets.get(node)?.has(at) === true
  }
}

/** The last rounds of a kind rescue that asked for escapes alone, and the walk they foretell. */
export class RoundHistory {
  private rounds: (readonly Escape[])[] = []
  private roots: (readonly Node[])[] = []
  /** The escapes of the round before the next one, which a jump may have placed. */
  private latest: readonly Escape[] = []
  /** The characters behind the content braces that the rounds asked for, by the node that holds them. */
  private readonly sorts = new Map<Node, Set<string>>()
  private readonly looks = new Set<string>()
  /** Every character the rounds have asked for. */
  private readonly marks = new Set<string>()
  /** The looks of the characters that stayed bare between those of one round and the next. */
  private readonly passed = new Set<string>()
  private readonly w: Writer
  private readonly group: readonly Node[]
  private read: Lines | null = null

  constructor(w: Writer, group: readonly Node[]) {
    this.w = w
    this.group = group
  }

  private get lines(): Lines {
    return this.read ??= new Lines(this.group)
  }

  /** Starts anew behind a jump that placed the round `latest` last. */
  restart(latest: readonly Escape[]): void {
    this.rounds = []
    this.roots = []
    this.latest = latest
  }

  push(failed: Check): void {
    if (failed.escapes.length === 0 || failed.forms.length + failed.retracted.length > 0) {
      this.restart([])
      return
    }
    for (const escape of failed.escapes) {
      this.looks.add(this.lines.look(escape))
      this.marks.add(markOf(escape))
    }
    this.addPassed(this.latest, new Places(failed.escapes))
    this.latest = [...failed.escapes]
    this.rounds = [...this.rounds.slice(-MAX_PERIOD), this.latest]
    const roots = braceRoots(failed)
    for (const [escape, root] of failed.contentBraces) this.sorts.set(root, (this.sorts.get(root) ?? new Set()).add(sortOf(escape)))
    this.roots = roots === null ? [] : [...this.roots.slice(1 - BRACE_ROUNDS), roots]
  }

  private addPassed(earlier: readonly Escape[], asked: Places): void {
    const stops = new Places(earlier)
    for (const escape of earlier) {
      const between: Escape[] = []
      let reached = false
      for (const place of this.lines.behind(this.w, escape, stops)) {
        reached = asked.has(place)
        if (reached) break
        between.push(place)
      }
      if (reached) for (const place of between) this.passed.add(this.lines.look(place))
    }
  }

  /**
   * C2-I-118: `opener`, the bare brackets of its text before `end` that the rounds after it ask for, and those of the
   * texts behind it up to one of `stops`. A bracket that looks like one the rounds passed over is left out, and one that
   * looks like neither ends the run (carve#8702).
   */
  run(opener: Escape, end: number, stops: Places): readonly Escape[] {
    const run = [opener]
    for (const place of this.lines.behind(this.w, opener, stops)) {
      if (place[0] === opener[0] && place[1] >= end) break
      const look = this.lines.look(place)
      if (this.looks.has(look) === this.passed.has(look)) break
      if (this.looks.has(look)) run.push(place)
    }
    return run
  }

  /** The walk that the last pushed round continues, with that round as its first. */
  walk(): Walk | null {
    if (this.rounds.length < 2) return null
    return this.braces() ?? this.alongLines()
  }

  /**
   * The bare braces in the content of the same missing nodes, the last one first. A round that comes to a new sort of
   * brace can also ask for braces far in front, which no later round repeats, so the walk ends before one (carve#8709).
   */
  private braces(): Walk | null {
    const [first, ...others] = this.roots
    if (first === undefined || this.roots.length < BRACE_ROUNDS) return null
    if (!others.every((roots) => roots.length === first.length && roots.every((root, at) => root === first[at]))) return null
    const lists = first.map((root) => this.knownSorts(root, contentBraces(this.w, root)))
    const seen = new Places([])
    for (const list of lists) for (const brace of list) if (!seen.add(brace)) return null
    return { phases: [lists], rounds: shortest([lists]) }
  }

  private knownSorts(root: Node, braces: readonly Escape[]): readonly Escape[] {
    const sorts = this.sorts.get(root)
    const end = braces.findIndex((brace) => sorts?.has(sortOf(brace)) !== true)
    return end < 0 ? braces : braces.slice(0, end)
  }

  private alongLines(): Walk | null {
    const asked = this.rounds.at(-1)
    if (asked === undefined) return null
    for (let period = 1; period < this.rounds.length; period++) {
      const earlier = this.rounds.at(-1 - period)
      if (earlier === undefined || !this.steady(period) || !this.follows(earlier, asked)) continue
      const starts = [asked, ...this.rounds.slice(this.rounds.length - period, -1)]
      const phases = this.phases(starts.map((escapes) => this.inOrder(escapes)))
      const rounds = Math.min(shortest(phases), this.roundsToCap(phases))
      const cycle = [earlier, ...starts.slice(1), asked].map((escapes) => this.inOrder(escapes))
      const walk = { phases, rounds: this.roundsInStep(phases, cycle, rounds) }
      // Two closers in a row look like a walk of their own, which ends at the brace of the longer cycle.
      if (walk.rounds >= LEAST_ROUNDS) return walk
    }
    return null
  }

  private inOrder(escapes: readonly Escape[]): readonly Escape[] {
    return [...escapes].sort((a, b) => this.lines.position(a) - this.lines.position(b))
  }

  /**
   * The rounds in which each place stands on the same side of the one before it as in `cycle`, the rounds asked last.
   * An extra or a missing character moves one phase against the others, and the rounds would not ask that way.
   */
  private roundsInStep(phases: readonly Phase[], cycle: readonly (readonly Escape[])[], rounds: number): number {
    const period = phases.length
    if (period === 1) return rounds
    const lists = phases[0]?.length ?? 0
    if (cycle.some((escapes) => escapes.length !== lists)) return 0
    for (let list = 0; list < lists; list++) {
      const forward = cycle.slice(1).map((escapes, phase) => this.isBehind(cycle[phase]?.[list], escapes[list]))
      for (let round = 1; round < rounds; round++) {
        const before = phases[(round - 1) % period]?.[list]?.[Math.floor((round - 1) / period)]
        const place = phases[round % period]?.[list]?.[Math.floor(round / period)]
        if (this.isBehind(before, place) !== forward[(round - 1) % period]) rounds = round
      }
    }
    return rounds
  }

  private isBehind(before: Escape | undefined, place: Escape | undefined): boolean {
    return before !== undefined && place !== undefined && this.lines.position(before) < this.lines.position(place)
  }

  /**
   * Whether the last rounds ask for as many places as those `period` before them. Where one asks for fewer, the
   * missing place may only pause, and a jump would skip what the rounds ask for there later.
   */
  private steady(period: number): boolean {
    return this.rounds.slice(period).every((escapes, at) => escapes.length === this.rounds[at]?.length)
  }

  /** Whether each of `asked` is the next bare place of its character behind one of `earlier`. */
  private follows(earlier: readonly Escape[], asked: readonly Escape[]): boolean {
    const stops = new Places(earlier)
    const next = new Places([])
    for (const escape of earlier) {
      const [behind] = this.lines.behind(this.w, escape, stops)
      if (behind !== undefined) next.add(behind)
    }
    return asked.every((escape) => next.has(escape))
  }

  /** One phase per round of `starts`: the first is still bare, the others are escaped and give their next places. */
  private phases(starts: readonly (readonly Escape[])[]): Phase[] {
    const stops = new Places(starts.flat())
    const phases: Escape[][][] = starts.map((escapes) => escapes.map(() => []))
    for (let list = 0; list < (starts[0]?.length ?? 0); list++) {
      const cycle = starts.map((escapes) => escapes[list])
      const marks = new Set(cycle.flatMap((start) => start === undefined ? [] : [markOf(start)]))
      const hurdles = [...this.marks].filter((mark) => !marks.has(mark)).join('')
      for (const mark of marks) {
        const turns = [...cycle.keys()].filter((phase) => cycle[phase] !== undefined && markOf(cycle[phase]) === mark)
        this.coming(cycle, turns, stops, hurdles).forEach((place, at) => {
          phases[turns[at % turns.length] ?? 0]?.[list]?.push(place)
        })
      }
    }
    return phases
  }

  /** The places of one character that the rounds in `turns` take by turns, from the one asked for last. */
  private coming(cycle: readonly (Escape | undefined)[], turns: readonly number[], stops: Places, hurdles: string): Escape[] {
    const bare = turns[0] === 0
    const last = cycle[bare ? 0 : turns.at(-1) ?? 0]
    if (last === undefined) return []
    const places = bare ? [last] : []
    for (const place of this.lines.behind(this.w, last, stops, hurdles)) {
      if (!this.looks.has(this.lines.look(place))) break
      places.push(place)
    }
    return places
  }

  /**
   * C2-I-118: a nest of more `[` than the reader pushes may read back only where its bare ones come down to the cap.
   * A walk over `[` stops short of that place, which is left to the rounds.
   */
  private roundsToCap(phases: readonly Phase[]): number {
    const starts = new Places([])
    for (const [start] of phases.flat()) if (start?.[0].value[start[1]] === BRACKET_OPEN) starts.add(start)
    if (starts.empty) return Infinity
    let periods = Infinity
    for (const nest of this.lines.nests(this.w, starts)) {
      if (nest.bare + CAP_MARGIN < DEPTH_CAP) continue
      periods = Math.min(periods, Math.floor((nest.bare - DEPTH_CAP - CAP_MARGIN) / nest.starts))
    }
    return phases.length * Math.max(0, periods)
  }
}

/** The nodes whose content braces the round asks for; null where it asks for anything else. */
function braceRoots(failed: Check): readonly Node[] | null {
  const roots = new Set<Node>()
  for (const escape of failed.escapes) {
    const root = failed.contentBraces.get(escape)
    if (root === undefined) return null
    roots.add(root)
  }
  return [...roots]
}

function markOf([text, at]: Escape): string {
  return text.value.charAt(at)
}

/** The character behind a brace, which decides what it opens. */
function sortOf([text, at]: Escape): string {
  return text.value.charAt(at + 1)
}

/** The bare braces in the content of `root` in the order its repair row asks for them, the last one first. */
function contentBraces(w: Writer, root: Node): Escape[] {
  return textsBelow(root).reverse()
    .flatMap((text) => bareOffsets(w, text, OPEN_BRACE).reverse().map((at): Escape => [text, at]))
}

function bareOffsets(w: Writer, text: TextNode, mark: string): number[] {
  const held = new Set(w.escapes.get(text))
  const offsets: number[] = []
  for (let at = text.value.indexOf(mark); at >= 0; at = text.value.indexOf(mark, at + 1)) if (!held.has(at)) offsets.push(at)
  return offsets
}

/** The rounds before the first that lacks an escape in one of its lists. */
function shortest(phases: readonly Phase[]): number {
  let rounds = Infinity
  for (const [phase, lists] of phases.entries()) {
    for (const list of lists) rounds = Math.min(rounds, phase + phases.length * list.length)
  }
  return rounds
}
