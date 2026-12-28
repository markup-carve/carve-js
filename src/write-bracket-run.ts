import { childNodes, type Node, type TextNode, writtenInlines } from './ast.ts'
import { pushAll, pushReversed } from './arrays.ts'
import { HOSTS } from './write-attribute-hosts.ts'
import { pairChildren } from './write-pairs.ts'
import { maskQuotedBrackets } from './write-quoted-brace.ts'
import type { Writer } from './write-state.ts'
import { ATTRIBUTE_SHIELDS, type ModeSwitches, NOTE_SHIELDS } from './write-switches.ts'
import {
  BRACKETED, BRACKET_CLOSE, BRACKET_OPEN, BRACKET_OPEN_CODE, LABEL_OPEN, NOTE_OPEN, NOTE_PREFIX, isBracketCode, MARK,
} from './write-tables.ts'

// Ruby punctuation separates attribute fragments while leaving label pairing continuous.
export function bracketChildren(node: Node): readonly Node[] {
  if (node.type !== 'ruby') return writtenInlines(node)
  return node.pairs.flatMap((pair): Node[] =>
    [...pair.base, { type: 'text', value: '(' }, ...pair.annotation, { type: 'text', value: ')' }])
}

export type Closer = [TextNode, number, [TextNode, number] | null]

const BLANK_LABEL = /^\[\^[ \t\n]*$/u

/**
 * C2-I-079: in a link that pairs no blank label, a `[^` with only blanks up to the closer is text, and the closer stays
 * its own. Before the braces of a span the same label can still take them, so a span keeps its escape.
 */
export function endsInBlankLabel(owner: Node, text: TextNode, at: number): boolean {
  if (owner.type !== 'link' || pairsBlankLabels(owner)) return false
  const children = childNodes(owner)
  let label = text.value.slice(at)
  for (const next of children.slice(children.indexOf(text) + 1)) {
    if (next.type !== 'text') return false
    label += next.value
  }
  return BLANK_LABEL.test(label)
}

function pairsBlankLabels(owner: Node): boolean {
  return owner.type === 'inline_footnote' || (owner.type === 'link' && (owner.refForm === 'collapsed' || owner.refForm === 'shortcut'))
}

/** C2-I-033: a quoted value can span adjacent text leaves after a wrapper is lost. */
export class BracketRun {
  private readonly bare: (node: TextNode, at: number) => boolean
  private readonly open: [TextNode, number][]
  private readonly closers: Closer[] = []
  private readonly parts: TextNode[] = []
  private readonly attached = new Set<TextNode>()
  private readonly pairBlanks: boolean
  private readonly shields: boolean
  private readonly switches: ModeSwitches | null

  constructor(bare: (node: TextNode, at: number) => boolean, open: [TextNode, number][], owner: Node, shields: boolean | ModeSwitches) {
    this.switches = typeof shields === 'boolean' ? null : shields
    this.shields = typeof shields === 'boolean' ? shields : shields.attributeShields
    this.pairBlanks = pairsBlankLabels(owner)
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
    const value = this.shields ? this.maskLabels(raw) : raw
    if (this.switches?.tests(ATTRIBUTE_SHIELDS) === true && (this.shields ? value : this.maskLabels(raw)) !== raw) {
      this.switches.note(ATTRIBUTE_SHIELDS)
    }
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

  // A blank reference normally contributes only its closer. When repairing an
  // attribute has exposed an opening bracket, pair the blank as ordinary text
  // so the exposed opener, not the blank's closer, gets the escape.
  private maskLabels(raw: string): string {
    const value = maskQuotedBrackets(raw, this.open.length)
    if (this.pairBlanks || !value.includes('[^')) return value
    const original = this.parts.map(node => node.value).join('')
    const prior = maskQuotedBrackets(original)
    let cursor = 0
    const labels = raw.replace(/\[\^(?=[ \t\n]*\])/g, (label: string, start: number) => {
      let exposed = false
      for (; cursor < start; cursor++) {
        if (value[cursor] === '[') exposed = prior[cursor] === ' '
        else if (value[cursor] === ']') exposed = false
      }
      return exposed ? label : '!^'
    })
    return maskQuotedBrackets(labels, this.open.length)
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

/** The text a scan for a pending note reads: without the brackets of the quoted values, unless a mode counts them. */
function noteValue(value: string, switches: ModeSwitches | undefined): string {
  if (switches === undefined || (switches.noteShields && !switches.tests(NOTE_SHIELDS))) return maskQuotedBrackets(value)
  const masked = maskQuotedBrackets(value)
  if (masked !== value) switches.note(NOTE_SHIELDS)
  return switches.noteShields ? masked : value
}

/** Preserve text offsets when an intact attribute crosses a text boundary. */
export function* noteFragments(nodes: readonly Node[], scan: TextNoteScan, w?: Pick<Writer, 'escapes' | 'switches'>):
Generator<[Node, string], void, void> {
  for (let at = 0; at < nodes.length;) {
    const node = nodes[at++]
    if (node === undefined) break
    if (node.type !== 'text') {
      yield [node, '']
      continue
    }
    const start = at - 1
    while (nodes[at]?.type === 'text') at++
    const run = nodes.slice(start, at)
    const values = bracketFragments(run, value => maskReferenceLabels(noteValue(value, w?.switches), scan.depth > 0), w?.escapes)
    for (const child of run) if (child.type === 'text') yield [child, values.get(child) ?? child.value]
  }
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

// A partner repair may detach a quoted attribute. The escapes that used to
// protect its brackets would now become literal characters inside the value.
export function protectedPartners(nodes: readonly Node[], escapes: ReadonlyMap<TextNode, readonly number[]>): [TextNode, number][] {
  const dropped: [TextNode, number][] = []
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const children = childNodes(node)
    pushAll(pending, children)
    if (!children.some(child => child.type === 'text' && child.value.includes('{'))) continue
    let run: TextNode[] = []
    for (const child of children) {
      if (child.type === 'text') run.push(child)
      else if (run.length) {
        pushAll(dropped, protectedInRun(run, escapes))
        run = []
      }
    }
    if (run.length) pushAll(dropped, protectedInRun(run, escapes))
  }
  return dropped
}

function protectedInRun(run: readonly TextNode[], escapes: ReadonlyMap<TextNode, readonly number[]>): [TextNode, number][] {
  const raw = run.map(node => node.value).join('')
  const scan = run.map(node => noteFragment(node, escapes.get(node), true)).join('')
  const masked = maskQuotedBrackets(scan, 0, raw)
  const dropped: [TextNode, number][] = []
  let offset = 0
  for (const node of run) {
    for (const at of escapes.get(node) ?? []) {
      if (masked[offset + at] === ' ' && isBracketCode(node.value.charCodeAt(at))) dropped.push([node, at])
    }
    offset += node.value.length
  }
  return dropped
}

// C2-I-076, C2-I-087: the first pass consumes a nonblank reference label
// up to its closer. Its internal brackets cannot deepen a pending note.
function maskReferenceLabels(value: string, pending: boolean): string {
  const ranges: [number, number][] = []
  let depth = pending ? 1 : 0
  for (let at = 0; at < value.length; at++) {
    if (depth === 0) {
      at = value.indexOf(NOTE_OPEN, at) + 1
      if (at === 0) break
      depth++
      continue
    }
    if (!value.startsWith('[^', at)) {
      depth += bracketDelta(value.charAt(at))
      continue
    }
    const end = value.indexOf(']', at + 2)
    if (end < 0) break
    ranges.push([at + 2, end])
    at = end
  }
  return maskLabelOpeners(value, ranges)
}

function bracketDelta(char: string): number {
  if (char === BRACKET_OPEN) return 1
  return char === BRACKET_CLOSE ? -1 : 0
}

function maskLabelOpeners(value: string, ranges: readonly [number, number][]): string {
  let result: string[] | undefined
  for (const [start, end] of ranges) {
    for (let i = start; i < end; i++) {
      if (value[i] !== '[') continue
      result ??= value.split('')
      result[i] = 'x'
    }
  }
  return result?.join('') ?? value
}

const NOTE_SYNTAX = new Set([NOTE_PREFIX, BRACKET_OPEN, '{', '"', "'"])

function noteFragment(node: TextNode, offsets?: readonly number[], closers = false): string {
  if (!offsets?.length) return node.value
  const value = node.value.split('')
  for (const at of offsets) {
    if (NOTE_SYNTAX.has(node.value.charAt(at)) || (closers && node.value[at] === BRACKET_CLOSE)) value[at] = '!'
  }
  return value.join('')
}

// An ordinary label may escape its caret. A collapsed label with the same
// key cannot, so let it use the note context instead (C2-W-075).
export function reserveCaret(scan: TextNoteScan, child: Node, bare?: Set<Node>): void {
  if (!scan.bare || !bare) return
  const pending = [child]
  for (const node of pending) {
    if (node.type === 'link' && (node.refForm === 'collapsed' || node.refForm === 'shortcut') && node.key?.startsWith('^')) {
      bare.delete(scan.bare)
      delete scan.bare
      return
    }
    pushAll(pending, childNodes(node))
  }
}

export interface TextNoteScan {
  bare?: Node
  masked: boolean
  crossed: boolean
  nested: boolean
  label: 'open' | 'caret' | 'key' | null
  blanks: number
  depth: number
  closers: [TextNode, number][]
  /** Whether the pending opener and its closers stand outside the wrapper being read. */
  inherited: boolean
  /** How many of the closers stand outside the wrapper. A label in it leaves them alone. */
  outside: number
  caret: boolean
  reconsider: boolean
  /** How many text `^[` stand open. */
  notes: number
  /** How many text `[` stood open where a later `^[` started its own count. */
  unclosed: number
  /** Whether a link that no note lets form stands behind the closers, which then wait for a later caret pair. */
  waiting: boolean
  /** Behind a caret pair that a note lets form: the open text `[` and the other open `^[`, which a later `]` closes first. */
  behind: { brackets: number, notes: number } | null
  /** Whether the rounds decide the text behind the next caret pair: one stands before it, or its brackets are not known. */
  deferred: boolean
}

function canStartNote(scan: TextNoteScan): boolean {
  return scan.depth === 0 || scan.closers.length > 0
}

function hasNoteOpener(value: string, afterCaret: boolean): boolean {
  return value.includes(NOTE_OPEN) || (afterCaret && value.startsWith(BRACKET_OPEN))
}

function startsTrial(scan: TextNoteScan, value: string, at: number): boolean {
  return value.startsWith(NOTE_OPEN, at) && (scan.masked || canStartNote(scan))
}

function openTrial(scan: TextNoteScan): void {
  if (scan.depth > 1) scan.unclosed += scan.depth - 1
  scan.depth = 1
  scan.notes++
}

export function scanTextNote(text: TextNode, scan: TextNoteScan, value: string): void {
  if (scan.depth === 0) { scan.blanks = 0; scan.crossed = false; scan.notes = 0; scan.unclosed = 0 }
  scan.reconsider ||= hasNoteOpener(text.value, scan.caret)
  let at = 0
  if (scan.caret && value[0] === BRACKET_OPEN && canStartNote(scan)) {
    openTrial(scan)
    at = 1
  }
  scan.caret = value.endsWith(NOTE_PREFIX)
  // On the scan, not in a local: V8 moves the comparison of a local into the loop below.
  scan.masked = value !== text.value
  for (; at < value.length; at++) {
    trackLabel(scan, value.charAt(at))
    if (startsTrial(scan, value, at)) {
      if (scan.inherited) { scan.closers = []; scan.outside = 0 }
      scan.inherited = false
      openTrial(scan)
      at++
    } else if (scan.depth > 0 && value[at] === BRACKET_OPEN) scan.depth++
    else if (scan.depth === 1 && value[at] === BRACKET_CLOSE) scan.closers.push([text, at])
    else if (scan.depth > 1 && value[at] === BRACKET_CLOSE) closeNested(scan)
  }
}

/** The first caret pair of a sequence places the closers behind it. The rounds decide those behind a later one. */
export function passCaretPair(scan: TextNoteScan, late: boolean): void {
  scan.behind = late && !scan.deferred ? { brackets: scan.unclosed + scan.depth - 1, notes: scan.notes - 1 } : null
  scan.deferred = true
}

/** C2-W-125 case eight: adds each `]` of `value` that would end the pending note behind its caret pair to `found`. */
export function lateClosers(text: TextNode, value: string, scan: TextNoteScan, found: [TextNode, number][]): void {
  const open = scan.behind
  if (open === null) return
  for (let at = 0; at < value.length; at++) {
    if (value.startsWith(LABEL_OPEN, at)) {
      // The rounds decide which bracket the closer behind a `[^` of text ends.
      scan.behind = null
      return
    }
    if (value[at] === BRACKET_OPEN) open.brackets++
    else if (value[at] !== BRACKET_CLOSE) continue
    else if (open.brackets > 0) open.brackets--
    else if (open.notes > 0) open.notes--
    else found.push([text, at])
  }
}

// C2-I-087: the opening bracket of a blank reference is text. Its closer
// can therefore end the pending note before a later label (C2-I-089).
function trackLabel(scan: TextNoteScan, ch: string): void {
  if (scan.blanks && ch === '{') scan.crossed = true
  if (ch === BRACKET_OPEN) scan.label = 'open'
  else if (scan.label === 'open' && ch === NOTE_PREFIX) scan.label = 'caret'
  else if (scan.label === 'caret' && !/[ \t\n\]]/.test(ch)) scan.label = 'key'
  else if (scan.label === 'open' || (scan.label === 'key' && ch === BRACKET_CLOSE)) scan.label = null
}

function closeNested(scan: TextNoteScan): void {
  if (scan.label === 'caret') scan.blanks++
  scan.label = null
  scan.depth--
}

const SCANNED: ReadonlySet<Node['type']> = new Set(['strong', 'emphasis'])

function holdsText(node: Node, part: string): boolean {
  return childNodes(node).some((child) => {
    if (child.type === 'footnote_ref') return child.key.includes(BRACKET_OPEN)
    return child.type === 'text' ? child.value.includes(part) : holdsText(child, part)
  })
}

export function enterNoteChild(scan: TextNoteScan, child: Node): void {
  // A span opening in a reference key contributes its closer to that key.
  if (child.type === 'span' && scan.label === 'key' && scan.depth > 1) scan.depth--
  scan.label = null
  // A `[` in a node that the scan does not enter can stay open in the note, and the rounds decide those. A link or span
  // holds pairs of brackets, except where a `[^` takes the closer.
  const opener = child.type === 'link' || child.type === 'span' ? LABEL_OPEN : BRACKET_OPEN
  if (!SCANNED.has(child.type) && holdsText(child, opener)) {
    scan.behind = null
    scan.deferred = true
  }
  if (scan.behind === null || child.type !== 'footnote_ref') return
  // C2-I-089: a note that a later `]` closes would take this reference as text. A `[` in its label leaves a bracket open.
  scan.behind.notes = 0
  scan.behind.brackets += child.key.split(BRACKET_OPEN).length - 1
}

/** Reads the content of a wrapper: a label in it belongs to an opener of its own before one outside it (C2-I-089). */
export function nestNote(scan: TextNoteScan, read: () => void): void {
  crossNoteBoundary(scan)
  const { nested, inherited, closers, outside } = scan
  scan.nested = scan.inherited = true
  scan.outside = closers.length
  read()
  // An opener inside the wrapper put these aside. A label behind the wrapper still needs them.
  if (!scan.inherited && scan.closers !== closers) {
    pushAll(closers, scan.closers)
    scan.closers = closers
  }
  scan.outside = Math.min(outside, scan.closers.length)
  scan.nested = nested
  scan.inherited = inherited
  crossNoteBoundary(scan)
}

export function crossNoteBoundary(scan: TextNoteScan): void {
  scan.crossed = scan.depth > 0
  if (scan.blanks >= scan.depth) scan.depth = 0
}

/**
 * The bare `]` in the content of `owner`, a bracketed node, each with the bare `[` of that content it closes, or
 * null. A bracketed node inside has its own content: it is skipped, or pushed to `inner` where that is given.
 */
export function contentClosers(owner: Node, bare: (node: TextNode, at: number) => boolean, shields: boolean | ModeSwitches,
  inner: Node[] | null, open: [TextNode, number][] = []): Closer[] {
  const run = new BracketRun(bare, open, owner, shields)
  const pending: (Node | null)[] = [...run.sequence(pairChildren(childNodes(owner)))].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node === null) run.finish()
    else if (node.type === 'text') run.add(node)
    else {
      run.finish()
      if (BRACKETED.has(node.type)) inner?.push(node)
      else {
        const children = run.sequence(pairChildren(bracketChildren(node)))
        if (children.length) pending.push(null)
        pushReversed(pending, children)
      }
    }
  }
  return run.finish()
}
