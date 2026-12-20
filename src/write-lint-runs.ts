// The text cases of C2-W-146. C2-W-108 uses the spelling before lint controls or options.
// Source positions are byte offsets. The writer and the rule patterns use string offsets.
import { forEachSlot, type DocumentNode, type Node } from './ast.ts'
import { type Line, markContent, maskLeaf, maskLine } from './lint-source.ts'
import { isAttributeLine } from './lines.ts'

const TEXT_BLOCKS: ReadonlySet<Node['type']> = new Set(['paragraph', 'caption', 'heading', 'definition_term', 'line'])
const TABLE: ReadonlySet<Node['type']> = new Set(['table_cell', 'table_row'])
const OPENER = /(?:^|[\s(\[]|(?:^|[^\\])(?:\\\\)*\\\{)[*/]\w/g
const ATTR_BLOCK = /\{(?:[^{}"'\\\n]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\\[\s\S])*\}/
const BEFORE_ATTRS = new RegExp(`(?:^|[^\\\\])(?:\\\\\\\\)*[*/_~=](${ATTR_BLOCK.source})(?:${ATTR_BLOCK.source})*`, 'gd')

interface Run {
  first: number
  last: number
  start: number
  end: number
  paragraph: boolean
}

export class WriterFindings {
  readonly source: string
  readonly lines: Line[]
  readonly chars: Uint32Array
  readonly leafMask: Uint8Array
  private readonly writable: ReadonlySet<number>
  private readonly leaves: Node[] = []
  private readonly runs: Run[] = []
  private readonly starts = new Set<number>()
  private readonly openers = new Map<number, number>()

  constructor(source: string, lines: Line[], chars: Uint32Array, writable: ReadonlySet<number>) {
    this.source = source
    this.lines = lines
    this.chars = chars
    this.leafMask = new Uint8Array(source.length)
    this.writable = writable
  }

  collect(tree: DocumentNode): Set<number> {
    this.visit(tree, false, 0)
    for (const [index, raw] of this.lines.entries()) {
      const line = maskLine(raw, this.leafMask)
      this.lines[index] = line
      const leaf = this.leaves[index]
      if (leaf === undefined) continue
      if (TEXT_BLOCKS.has(leaf.type)) this.blockMarks(line, leaf)
      if (leaf.type === 'paragraph' || leaf.type === 'heading' || TABLE.has(leaf.type)) this.tags(line)
    }
    for (const run of this.runs) this.inlineMarks(run)
    if (this.openers.size > 0) this.unclosed()
    return this.starts
  }

  private visit(node: Node, paragraph: boolean, quotes: number): void {
    const pos = node.pos
    // A caption owns its paragraph's lines and inline runs.
    if (pos !== undefined && this.leaves[pos.startLine - 1]?.type !== 'caption' && (TEXT_BLOCKS.has(node.type) || TABLE.has(node.type))) {
      for (let n = pos.startLine; n <= pos.endLine; n++) this.leaves[n - 1] = node
      paragraph = node.type === 'paragraph'
    }
    markContent(node, this)
    maskLeaf(node, undefined, this, quotes)
    if (node.type === 'block_quote') quotes++
    forEachSlot(node, children => this.children(children, paragraph, quotes))
  }

  // A raw run spans consecutive text and soft breaks in one slot. A formed closer
  // is never in the run, which excludes case two of emphasis-marker-before-attributes.
  private children(children: readonly Node[], paragraph: boolean, quotes: number): void {
    let run: Run | undefined
    for (const child of children) {
      this.visit(child, paragraph, quotes)
      if (child.type !== 'text' && child.type !== 'soft_break') {
        run = undefined
        continue
      }
      const pos = child.pos
      if (pos === undefined) continue
      const end = this.chars[pos.endOffset] ?? this.source.length
      if (run === undefined) {
        run = { start: this.chars[pos.startOffset] ?? 0, end, first: pos.startLine, last: pos.endLine, paragraph }
        this.runs.push(run)
      } else {
        run.end = end
        run.last = pos.endLine
      }
    }
  }

  private blockMarks(line: Line, leaf: Node): void {
    const first = leaf.pos?.startLine === line.number
    const prefix = /^[ \t]*(?:> [ \t]*)*/.exec(line.text)?.[0].length ?? 0
    const start = first && leaf.pos !== undefined ? this.chars[leaf.pos.startOffset] ?? line.start : line.start + prefix
    const candidate = line.text.slice(start - line.start).replace(/[ \t]+$/, '')
    if (first && /^(?:~~~|:{3,}\S)/.test(candidate)) this.starts.add(start)
    if (/^\{[.#_A-Za-z]/.test(candidate) && !isAttributeLine(candidate, 0, candidate.length)) this.starts.add(start)
    const at = line.content ?? line.start + prefix
    const body = line.text.slice(at - line.start).replace(/[ \t]+$/, '')
    if (body.startsWith('|') && body !== '|' && !/\|(?:[ \t]*\{[^{}]*\})?[ \t\x00]*$/.test(body)) this.starts.add(at)
  }

  // Lint reports the first tag outside HTML comments. A later one can only become
  // visible when the previous tag begins in text, for example outside a link title.
  private tags(line: Line): void {
    let covered = 0
    for (const match of line.text.matchAll(/<!--|<\/?[A-Za-z][\w:-]*(?:\s[^<>]*)?\/?>/gu)) {
      if (match.index < covered) continue
      if (match[0] === '<!--') {
        const close = line.text.indexOf('-->', match.index + 4)
        if (close < 0) break
        covered = close + 3
        continue
      }
      const at = line.start + match.index
      if (!this.writable.has(at)) break
      this.starts.add(at)
    }
  }

  private inlineMarks(run: Run): void {
    const text = this.source.slice(run.start, run.end)
    if (text.includes('{')) this.attributeMarks(text, run.start)
    if (!run.paragraph) return
    const star = text.lastIndexOf('*')
    const slash = text.lastIndexOf('/')
    for (const match of text.matchAll(OPENER)) {
      const index = match.index + match[0].length - 2
      if (index !== (text[index] === '*' ? star : slash)) continue
      const at = run.start + index
      if (index === 0 && this.lines[run.first - 1]?.content !== at) continue
      if (text[index] === '/' && this.exemptSlash(at, run)) continue
      this.openers.set(at, run.end)
    }
  }

  private attributeMarks(text: string, start: number): void {
    for (const match of text.matchAll(BEFORE_ATTRS)) {
      const block = match.indices?.[1]
      if (block !== undefined && isAttributeLine(text, block[0], block[1])) this.starts.add(start + block[0] - 1)
    }
  }

  private exemptSlash(at: number, run: Run): boolean {
    if (this.source.slice(at - 2, at) === '](') return true
    const line = this.lines[run.last - 1]
    return line !== undefined && at >= line.start && this.leaves[run.last - 1] !== this.leaves[run.last] &&
      /^\/\w+[.!?,;:]*\s*$/.test(line.text.slice(at - line.start))
  }

  // Each unclosed mark must be last in its own raw run and in the masked rest of
  // its paragraph. Escaping a later run exposes the preceding one. Batch the chain
  // into one readback, stopping at a mark that cannot itself be escaped.
  private unclosed(): void {
    const blocked = new Map<string, number>()
    for (let i = this.lines.length - 1; i >= 0; i--) {
      if (this.leaves[i] !== this.leaves[i + 1]) blocked.clear()
      const line = this.lines[i]
      if (line !== undefined) this.checkTail(line, blocked)
    }
  }

  private checkTail(line: Line, blocked: Map<string, number>): void {
    for (let j = line.text.length - 1; j >= 0; j--) {
      const mark = line.text[j]
      if (mark !== '*' && mark !== '/') continue
      const at = line.start + j
      const end = this.openers.get(at)
      const later = blocked.get(mark)
      // The line lookup is strictly after the run. A trailing soft break
      // can end the run exactly at the start of the next physical line.
      if (end !== undefined && (later === undefined || later === end) && this.writable.has(at)) this.starts.add(at)
      else if (later === undefined) blocked.set(mark, line.start)
    }
  }
}
