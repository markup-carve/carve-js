import { type Node, type TextNode, writtenInlines } from './ast.ts'
import { HOSTS } from './write-attribute-hosts.ts'
import { maskQuotedBrackets } from './write-quoted-brace.ts'
import { BRACKET_CLOSE, BRACKET_OPEN, BRACKET_OPEN_CODE, NOTE_OPEN, NOTE_PREFIX, isBracketCode, MARK } from './write-tables.ts'

// Ruby punctuation separates attribute fragments while leaving label pairing continuous.
export function bracketChildren(node: Node): readonly Node[] {
  if (node.type !== 'ruby') return writtenInlines(node)
  return node.pairs.flatMap((pair): Node[] =>
    [...pair.base, { type: 'text', value: '(' }, ...pair.annotation, { type: 'text', value: ')' }])
}

export type Closer = [TextNode, number, [TextNode, number] | null]

/** C2-I-033: a quoted value can span adjacent text leaves after a wrapper is lost. */
export class BracketRun {
  private readonly bare: (node: TextNode, at: number) => boolean
  private readonly open: [TextNode, number][]
  private readonly closers: Closer[] = []
  private readonly parts: TextNode[] = []
  private readonly attached = new Set<TextNode>()

  constructor(bare: (node: TextNode, at: number) => boolean, open: [TextNode, number][]) {
    this.bare = bare
    this.open = open
  }

  // A brace touching an attribute host would become its attributes. The writer has
  // to escape that brace, which leaves its brackets exposed to the surrounding label.
  sequence(nodes: readonly Node[]): readonly Node[] {
    let host = false
    for (const node of nodes) {
      if (host && node.type === 'text' && node.value.startsWith('{')) this.attached.add(node)
      if (node.type !== 'text' || node.value !== '') host = HOSTS.has(node.type) || Object.hasOwn(MARK, node.type)
    }
    return nodes
  }

  add(node: TextNode): void {
    this.parts.push(node)
  }

  finish(): Closer[] {
    if (this.parts.length === 0) return this.closers
    const raw = this.parts.map(node => this.fragment(node)).join('')
    const value = maskQuotedBrackets(raw, this.open.length)
    let offset = 0
    for (const node of this.parts) {
      for (let at = 0; at < node.value.length; at++) {
        const ch = value.charCodeAt(offset + at)
        if (!isBracketCode(ch) || !this.bare(node, at)) continue
        if (ch === BRACKET_OPEN_CODE) this.open.push([node, at])
        else this.closers.push([node, at, this.open.pop() ?? null])
      }
      offset += node.value.length
    }
    this.parts.length = 0
    return this.closers
  }

  // An escaped closer cannot host attributes. An escaped quote cannot delimit a value.
  // Mask both before joining the leaves, keeping the original offsets for repair.
  private fragment(node: TextNode): string {
    return node.value.replace(/["'\[\]{]/g, (mark: string, at: number) => {
      if (mark === '{' && at === 0 && this.attached.has(node)) return '!'
      return this.bare(node, at) ? mark : '!'
    })
  }
}

/** Preserve text offsets when an intact attribute crosses a text boundary. */
export function noteFragments(nodes: readonly Node[], escapes?: ReadonlyMap<TextNode, readonly number[]>): Map<TextNode, string> {
  return bracketFragments(nodes, value => maskReferenceLabels(maskQuotedBrackets(value)), escapes)
}

export function bracketFragments(nodes: readonly (Node | null)[], mask: (value: string) => string = maskQuotedBrackets,
  escapes?: ReadonlyMap<TextNode, readonly number[]>): Map<TextNode, string> {
  const values = new Map<TextNode, string>()
  let run: TextNode[] = []
  function flush(): void {
    if (run.length === 0) return
    const raw = run.map(node => noteFragment(node, escapes?.get(node))).join('')
    const masked = mask(raw)
    let at = 0
    for (const node of run) {
      values.set(node, masked.slice(at, at + node.value.length))
      at += node.value.length
    }
    run = []
  }
  for (const node of nodes) {
    if (node?.type === 'text') run.push(node)
    else flush()
  }
  flush()
  return values
}

// C2-I-076, C2-I-087: the first pass consumes a nonblank reference label
// up to its closer. Its internal brackets cannot deepen a pending note.
function maskReferenceLabels(value: string): string {
  let result: string[] | undefined
  const opener = value.indexOf(NOTE_OPEN)
  if (opener < 0) return value
  for (let at = value.indexOf('[^', opener + NOTE_OPEN.length); at >= 0; at = value.indexOf('[^', at + 1)) {
    const end = value.indexOf(']', at + 2)
    if (end < 0) break
    for (let i = at + 2; i < end; i++) {
      if (value[i] !== '[') continue
      result ??= value.split('')
      result[i] = 'x'
    }
    at = end
  }
  return result?.join('') ?? value
}

const NOTE_SYNTAX = new Set([NOTE_PREFIX, BRACKET_OPEN, '{', '"', "'"])

function noteFragment(node: TextNode, offsets?: readonly number[]): string {
  if (!offsets?.length) return node.value
  const value = node.value.split('')
  for (const at of offsets) if (NOTE_SYNTAX.has(node.value.charAt(at))) value[at] = '!'
  return value.join('')
}

export interface TextNoteScan {
  nested: boolean
  label: 'open' | 'caret' | null
  blanks: number
  depth: number
  closers: [TextNode, number][]
  caret: boolean
  reconsider: boolean
}

function canStartNote(scan: TextNoteScan): boolean {
  return scan.depth === 0 || scan.closers.length > 0
}

function hasNoteOpener(value: string, afterCaret: boolean): boolean {
  return value.includes(NOTE_OPEN) || (afterCaret && value.startsWith(BRACKET_OPEN))
}

export function scanTextNote(text: TextNode, scan: TextNoteScan, value: string): void {
  if (scan.depth === 0) scan.blanks = 0
  scan.reconsider ||= hasNoteOpener(text.value, scan.caret)
  let at = 0
  if (scan.caret && value[0] === BRACKET_OPEN && canStartNote(scan)) {
    scan.depth = 1
    at = 1
  }
  scan.caret = value.endsWith(NOTE_PREFIX)
  for (; at < value.length; at++) {
    trackLabel(scan, value.charAt(at))
    if (canStartNote(scan) && value.startsWith(NOTE_OPEN, at)) {
      scan.depth = 1
      at++
    } else if (scan.depth > 0 && value[at] === BRACKET_OPEN) scan.depth++
    else if (scan.depth === 1 && value[at] === BRACKET_CLOSE) scan.closers.push([text, at])
    else if (scan.depth > 1 && value[at] === BRACKET_CLOSE) closeNested(scan)
  }
}

// C2-I-087: the opening bracket of a blank reference is text. Its closer
// can therefore end the pending note before a later label (C2-I-089).
function trackLabel(scan: TextNoteScan, ch: string): void {
  if (ch === BRACKET_OPEN) scan.label = 'open'
  else if (scan.label === 'open' && ch === NOTE_PREFIX) scan.label = 'caret'
  else if (scan.label !== 'caret' || !/[ \t\n\]]/.test(ch)) scan.label = null
}

function closeNested(scan: TextNoteScan): void {
  if (scan.label === 'caret') scan.blanks++
  scan.label = null
  scan.depth--
}
