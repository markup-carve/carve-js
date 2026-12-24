// The text cases of C2-W-146. C2-W-108 uses the spelling before lint controls or options.
// Source positions are byte offsets. The writer and the rule patterns use string offsets.
import { captionOf, forEachSlot, type DocumentNode, type Node } from './ast.ts'
import { TAG_OR_PREFIX, BEFORE_ATTRS, FENCE_TEXT, INLINE_OPENER, PATH_WORD } from './write-lint-patterns.ts'
import { bodyStartOf, type Line, markContent, maskLeaf, maskLine, OPAQUE_LEAF_TYPES, quotedStart, trimEndAt } from './lint-source.ts'
import { inQuotedBrace, quotedPairMarks } from './write-quoted-brace.ts'
import { nextPair, pairEnd, type ScheduledMark } from './pair-marks.ts'
import { PAIR_RULES } from './write-pairs.ts'
import { BarePairRounds } from './write-bare-pair-rounds.ts'
import { isAttributeLine } from './lines.ts'
import type { LayoutTrace } from './ast-inline.ts'

const ATTRIBUTE_PREFIX = /^\{[.#_A-Za-z]/
const TEXT_BLOCKS: ReadonlySet<Node['type']> = new Set(['paragraph', 'caption', 'heading', 'definition_term', 'line'])
const TABLE: ReadonlySet<Node['type']> = new Set(['table_cell', 'table_row'])

interface Run {
  first: number
  last: number
  start: number
  end: number
  paragraph: boolean
  codeTitle: boolean
  /** A piece of a joined text, whose pairs nothing else asks for. */
  joined?: true
  before: string
  after: string
}

// The strict line lookup skips the following line when a soft break ends
// exactly at its start. Keep its blockers separate from the lines beyond.
class DelimiterTail {
  private line = -1
  private through = 0
  private beyond = 0

  add(start: number, end: number | undefined, boundaryLost: number): number {
    const exposed = end === undefined ? Infinity : 1 + (end === this.line ? this.beyond : this.through)
    // A concurrent underline request still leaves the opener eligible this
    // round. An earlier one puts a backslash between it and its word.
    const round = exposed > boundaryLost ? Infinity : exposed
    if (this.line !== start) {
      this.beyond = this.through
      this.line = start
    }
    this.through = Math.max(this.through, round)
    return round
  }
}

export class WriterFindings {
  readonly source: string
  readonly lines: Line[]
  readonly chars: Uint32Array
  readonly leafMask: Uint8Array
  private readonly writable: ReadonlySet<number>
  private readonly leaves: Node[] = []
  private readonly runs: Run[] = []
  private readonly starts = new Map<number, number>()
  private readonly openers = new Map<number, number>()
  private readonly tagLines: number[][] = []
  private readonly attributeLines = new Map<number, string>()
  private readonly trace: LayoutTrace | null

  constructor(source: string, lines: Line[], chars: Uint32Array, writable: ReadonlySet<number>, trace: LayoutTrace | null) {
    this.trace = trace
    this.source = source
    this.lines = lines
    this.chars = chars
    this.leafMask = new Uint8Array(source.length)
    this.writable = writable
  }

  collect(tree: DocumentNode, pairs: ReadonlySet<ScheduledMark> | null, settled = false) {
    this.visit(tree, false, 0)
    for (const [index, raw] of this.lines.entries()) {
      const line = maskLine(raw, this.leafMask)
      this.lines[index] = line
      const leaf = this.leaves[index]
      if (leaf === undefined) continue
      if (TEXT_BLOCKS.has(leaf.type)) this.blockMarks(line, leaf)
      if (leaf.type === 'paragraph' || leaf.type === 'heading' || TABLE.has(leaf.type)) this.collectTags(line)
    }
    for (const run of this.runs) this.inlineMarks(run)
    const batch = this.scheduleRounds(settled && pairs !== null ? new Set(['~~', '~', '_', '=']) : pairs)
    for (const run of this.runs) if (settled || run.joined) this.survivingPairs(run, batch)
    return { starts: this.starts, batch, runs: this.runs }
  }

  // C2-W-146: a formed node splits a supplied text leaf into independent runs.
  // Read the emitted escapes as they stand and request only positioned text marks.
  private survivingPairs(run: Run, batch: boolean): void {
    const from = run.start - run.before.length
    const raw = this.source.slice(from, run.end + run.after.length)
    for (const [mark, id] of PAIR_RULES) {
      if (batch && !run.codeTitle && mark !== '**') continue
      for (let at = nextPair(raw, mark, id, run.before.length); at >= 0; at = nextPair(raw, mark, id, pairEnd)) {
        if (from + pairEnd > run.end) continue
        this.requestMark(from + at, mark.length)
      }
    }
  }

  private requestMark(at: number, length: number): void {
    for (let i = at; i < at + length; i++) if (this.writable.has(i)) this.starts.set(i, 1)
  }

  private scheduleRounds(pairs: ReadonlySet<ScheduledMark> | null): boolean {
    // Batch only complete rounds. An unscheduled request could change
    // readback in a later round with a tag or emphasis opener.
    const batch = pairs !== null && this.starts.size === 0
    for (const tags of this.tagLines) {
      for (const [index, at] of tags.entries()) this.starts.set(at, index + 1)
    }
    if (batch) this.schedulePairs(pairs)
    if (this.openers.size > 0) this.unclosed()
    if (batch) this.exposedBraces()
    else this.keepFirstRound()
    return batch
  }

  private schedulePairs(pairs: ReadonlySet<ScheduledMark>): void {
    // Escaping a double opener removes both of its marks from the single
    // scan on the next round. Single openers cannot be part of a double.
    if (pairs.has('~~')) this.pairRounds('~~')
    for (const mark of pairs) if (mark !== '~~') this.pairRounds(mark)
  }

  private pairRounds(mark: ScheduledMark): void {
    for (const run of this.runs) {
      if (run.codeTitle) continue
      const text = this.source.slice(run.start, run.end)
      if (!text.includes(mark)) continue
      const rounds = new BarePairRounds(mark, text, run, this.starts)
      for (const [at, round] of rounds.requests(run.joined && quotedPairMarks(text, run.start))) {
        if (this.writable.has(at)) this.starts.set(at, round)
      }
    }
  }

  private keepFirstRound(): void {
    for (const [at, round] of this.starts) if (round > 1) this.starts.delete(at)
  }

  // C2-W-107 masks only the escaped punctuation. Quoted values can still
  // be valid. A newly invalid line requests its brace in the next round.
  private exposedBraces(): void {
    for (const [start, candidate] of this.attributeLines) {
      const cursor = { at: 0, brace: false, quote: 0 }
      let first = Infinity
      const masked = candidate.replace(/[<*/=_~]/g, (mark: string, offset: number) => {
        const round = this.starts.get(start + offset)
        if (round === undefined) return mark
        if (!inQuotedBrace(candidate, offset, cursor)) first = Math.min(first, round)
        return '\\\0'
      })
      // The first underscore can itself be the initial escape. In that
      // spelling the brace no longer starts a reportable attribute fragment.
      if (first === Infinity || this.starts.get(start + 1) === first) continue
      if (!isAttributeLine(masked, 0, masked.length)) this.starts.set(start, first + 1)
    }
  }

  private visit(node: Node, paragraph: boolean, quotes: number): void {
    const pos = node.pos
    // A caption owns its paragraph's lines and inline runs.
    if (pos !== undefined && this.leaves[pos.startLine - 1]?.type !== 'caption' && (TEXT_BLOCKS.has(node.type) || TABLE.has(node.type))) {
      for (let n = pos.startLine; n <= pos.endLine; n++) this.leaves[n - 1] = node
      paragraph = node.type === 'paragraph'
    } else if (node.type === 'paragraph') paragraph = true
    if (pos === undefined && node.type === 'table_row') this.joinedRow(node)
    markContent(node, this)
    maskLeaf(node, undefined, this, quotes)
    if (node.type === 'block_quote') quotes++
    forEachSlot(node, children => this.children(children, paragraph, quotes, node.type === 'code_block'))
    this.unmaskCaption(node)
  }

  /** C2-W-107: lint reads the caption of a block whose own lines are opaque as it stands, spans included. */
  private unmaskCaption(node: Node): void {
    const pos = OPAQUE_LEAF_TYPES.has(node.type) ? captionOf(node)?.pos : undefined
    if (pos === undefined) return
    this.leafMask.fill(0, this.chars[pos.startOffset] ?? 0, this.chars[pos.endOffset] ?? this.source.length)
  }

  /** C2-W-157: every line of a row that a continuation row joined is a line of that row. */
  private joinedRow(node: Node): void {
    const row = this.trace?.blocks.get(node)
    if (row === undefined) return
    let low = 0
    for (let high = this.lines.length - 1; low < high;) {
      const middle = (low + high) >> 1
      if ((this.lines[middle]?.end ?? 0) > row.start) high = middle
      else low = middle + 1
    }
    for (let index = low; (this.lines[index]?.start ?? Infinity) < row.end; index++) this.leaves[index] = node
  }

  // A raw run spans consecutive text and soft breaks in one slot. A formed closer
  // is never in the run, which excludes case two of emphasis-marker-before-attributes.
  private children(children: readonly Node[], paragraph: boolean, quotes: number, codeTitle: boolean): void {
    let run: Run | undefined
    for (const child of children) {
      this.visit(child, paragraph, quotes)
      if (child.type !== 'text' && child.type !== 'soft_break') {
        run = undefined
        continue
      }
      const pos = child.pos
      if (pos === undefined) {
        for (const { start, end } of this.trace?.joined.get(child) ?? []) this.joinedRun(start, end)
        run = undefined
        continue
      }
      const end = this.chars[pos.endOffset] ?? this.source.length
      if (run === undefined) {
        const start = this.chars[pos.startOffset] ?? 0
        run = {
          start, end, first: pos.startLine, last: pos.endLine, paragraph, codeTitle,
          before: this.source[start - 1] ?? '', after: this.source[end] ?? '',
        }
        this.runs.push(run)
      } else {
        run.end = end
        run.after = this.source[end] ?? ''
        run.last = pos.endLine
      }
    }
  }

  /** A piece of a joined text is a run of its own, as in a row without a continuation. */
  private joinedRun(start: number, end: number): void {
    this.runs.push({ start, end, first: 0, last: 0, paragraph: false, codeTitle: false, joined: true,
      before: this.source[start - 1] ?? '', after: this.source[end] ?? '' })
  }

  private blockMarks(line: Line, leaf: Node): void {
    const first = leaf.pos?.startLine === line.number
    const start = first && leaf.pos !== undefined ? this.chars[leaf.pos.startOffset] ?? line.start : quotedStart(line)
    const end = trimEndAt(line.text, 0)
    const candidate = line.text.slice(start - line.start, end)
    if (this.writable.has(start)) this.blockStart(candidate, start, first)
    const at = bodyStartOf(line)
    const body = line.text.slice(at - line.start, end)
    if (this.writable.has(at) && body.startsWith('|') && body !== '|' && !/\|(?:[ \t]*\{[^{}]*\})?[ \t\x00]*$/.test(body)) {
      this.starts.set(at, 1)
    }
  }

  private blockStart(candidate: string, start: number, first: boolean): void {
    if (first && FENCE_TEXT.test(candidate)) this.starts.set(start, 1)
    if (!ATTRIBUTE_PREFIX.test(candidate)) return
    if (!isAttributeLine(candidate, 0, candidate.length)) {
      this.starts.set(start, 1)
      return
    }
    if (/[<*/=_~]/.test(candidate)) this.attributeLines.set(start, candidate)
  }

  // The next tag may start inside an unfinished tag. A backslash masks
  // its angle and exposes the outer tag, up to the first unwritable mark.
  private collectTags(line: Line): void {
    if (!line.text.includes('<')) return
    const tags: number[] = []
    this.tagLines.push(tags)
    const chain: number[] = []
    let from = 0
    while (line.text.includes('<', from)) {
      const match = TAG_OR_PREFIX.exec(line.text.slice(from))
      const tag = match?.groups?.tag
      if (match === null || tag === undefined) break
      const end = from + match[0].length
      const start = end - tag.length
      if (start !== from) chain.length = 0
      chain.push(line.start + start)
      from = end
      if (!tag.endsWith('>')) continue
      for (let at = chain.pop(); at !== undefined; at = chain.pop()) {
        if (!this.writable.has(at)) return
        tags.push(at)
      }
    }
  }

  private inlineMarks(run: Run): void {
    const text = this.source.slice(run.start, run.end)
    if (text.includes('{')) this.attributeMarks(text, run.start)
    if (!run.paragraph) return
    const star = text.lastIndexOf('*')
    const slash = text.lastIndexOf('/')
    for (const match of text.matchAll(INLINE_OPENER)) {
      const index = match.index + match[0].length - 2
      if (index !== (text[index] === '*' ? star : slash)) continue
      const at = run.start + index
      if (index === 0 && !this.atBodyStart(run, at)) continue
      if (text[index] === '/' && this.exemptSlash(at, run)) continue
      this.openers.set(at, run.end)
    }
  }

  private atBodyStart(run: Run, at: number): boolean {
    const line = this.lines[run.first - 1]
    return line !== undefined && bodyStartOf(line) === at
  }

  private attributeMarks(text: string, start: number): void {
    for (const match of text.matchAll(BEFORE_ATTRS)) {
      const block = match.indices?.groups?.blk
      if (block === undefined) continue
      const at = start + block[0] - 1
      if (this.writable.has(at) && isAttributeLine(text, block[0], block[1])) this.starts.set(at, 1)
    }
  }

  private exemptSlash(at: number, run: Run): boolean {
    if (this.source.slice(at - 2, at) === '](') return true
    const line = this.lines[run.last - 1]
    return line !== undefined && at >= line.start && this.leaves[run.last - 1] !== this.leaves[run.last] &&
      PATH_WORD.test(line.text.slice(at - line.start))
  }

  // Each unclosed mark must be last in its own raw run and in the masked rest of
  // its paragraph. Escaping a later run exposes the preceding one. Batch the chain
  // into one readback, stopping at a mark that cannot itself be escaped.
  private unclosed(): void {
    let star = new DelimiterTail()
    let slash = new DelimiterTail()
    for (let i = this.lines.length - 1; i >= 0; i--) {
      if (this.leaves[i] !== this.leaves[i + 1]) {
        star = new DelimiterTail()
        slash = new DelimiterTail()
      }
      const line = this.lines[i]
      if (line !== undefined) this.checkTail(line, star, slash)
    }
  }

  private checkTail(line: Line, star: DelimiterTail, slash: DelimiterTail): void {
    for (let j = line.text.length - 1; j >= 0; j--) {
      const mark = line.text[j]
      if (mark !== '*' && mark !== '/') continue
      const at = line.start + j
      const tail = mark === '*' ? star : slash
      const lost = line.text[j + 1] === '_' ? this.starts.get(at + 1) : undefined
      const round = tail.add(line.start, this.writable.has(at) ? this.openers.get(at) : undefined, lost ?? Infinity)
      if (round !== Infinity) this.starts.set(at, round)
    }
  }
}
