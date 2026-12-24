// C2-W-088: the chains of braced closers and openers that one repeated round of the kind rescue escapes
// (carve#8014, carve#8023, carve-js#6499).
import { BRACED_CLOSER_MARKS, BRACE_CLOSE, BRACE_OPEN, OPEN_BRACE } from './write-tables.ts'
import { childNodes, forEachSlot, type DocumentNode, type Node, type TextNode } from './ast.ts'
import { CLOSING_MARKS } from './write-closing-marks.ts'
import type { Check } from './write-check-state.ts'
import { isEscaped } from './write-compare-values.ts'
import { spelledBytes } from './write-inline-text.ts'
import { locateTexts, type TextStarts } from './write-text-locations.ts'

type Escape = [TextNode, number]
type TextChains = Map<TextNode, number[]>
type OwnerChains = Map<Node, Map<string, TextChains>>

const ENCODER = new TextEncoder()

/**
 * Behind an escaped braced closer `m}`, each later `m}` in its owner's direct text children ends that node early once
 * the one before it is escaped. One round takes the chain up to the first `{m` that opens in the failed parse.
 */
export function laterClosers(failed: Check, parsed: DocumentNode | null, group: readonly Node[]): Escape[] {
  const owners = textOwners(group)
  const chains: OwnerChains = new Map()
  const unowned = new Map<TextNode, Map<string, number[]>>()
  const closers = closerOffsets(failed)
  for (const [text, at] of [...failed.closers, ...failed.escapes]) {
    const mark = text.value.charAt(at)
    if (text.value.charCodeAt(at + 1) !== BRACE_CLOSE || !BRACED_CLOSER_MARKS.includes(mark)) continue
    const owner = owners.get(text)
    if (owner === undefined || CLOSING_MARKS.get(owner.type) !== mark) {
      if (!closers.get(text)?.has(at)) continue
      addUnowned(unowned, text, mark, at)
      continue
    }
    addOwned(chains, owner, text, mark, at)
  }
  const openers = new ParsedOpeners(parsed)
  const locator = new TextLocator(failed, group)
  const later: Escape[] = []
  for (const [owner, byMark] of chains) for (const [mark, starts] of byMark) {
    walkChildren(failed, openers, locator, owner, mark, starts, later)
  }
  for (const [text, byMark] of unowned) {
    for (const [mark, starts] of byMark) new Chain(failed, openers, locator, text, mark).walk(starts.sort((a, b) => a - b), later)
  }
  return later
}

function closerOffsets(failed: Check): Map<TextNode, Set<number>> {
  const closers = new Map<TextNode, Set<number>>()
  for (const [text, at] of failed.closers) {
    const offsets = closers.get(text) ?? new Set<number>()
    offsets.add(at)
    closers.set(text, offsets)
  }
  return closers
}

function addUnowned(chains: Map<TextNode, Map<string, number[]>>, text: TextNode, mark: string, at: number): void {
  const byMark = chains.get(text) ?? new Map<string, number[]>()
  chains.set(text, byMark)
  byMark.set(mark, [...(byMark.get(mark) ?? []), at])
}

function addOwned(chains: OwnerChains, owner: Node, text: TextNode, mark: string, at: number): void {
  const byMark = chains.get(owner) ?? new Map<string, TextChains>()
  chains.set(owner, byMark)
  const byText = byMark.get(mark) ?? new Map<TextNode, number[]>()
  byMark.set(mark, byText)
  byText.set(text, [...(byText.get(text) ?? []), at])
}

function walkChildren(failed: Check, openers: ParsedOpeners, locator: TextLocator, owner: Node, mark: string,
  starts: TextChains, later: Escape[]): void {
  let active = false
  for (const child of childNodes(owner)) {
    if (child.type !== 'text') continue
    const offsets = starts.get(child) ?? []
    if (!active && offsets.length === 0) continue
    active = new Chain(failed, openers, locator, child, mark).walk(offsets.sort((a, b) => a - b), later, active)
  }
}

/** Direct owners of text in the supplied tree, excluding texts inside nested inline siblings. */
function textOwners(group: readonly Node[]): Map<TextNode, Node> {
  const owners = new Map<TextNode, Node>()
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    forEachSlot(node, (children) => {
      for (const child of children) {
        if (child.type === 'text') owners.set(child, node)
        else pending.push(child)
      }
    })
  }
  return owners
}

/** The chains of one mark in one text node: each from an escaped closer up to the first `{m` that opens a node. */
class Chain {
  private readonly failed: Check
  private readonly openers: ParsedOpeners
  private readonly locator: TextLocator
  private readonly text: TextNode
  private readonly mark: string
  private readonly value: string
  private readonly opener: string
  private readonly closer: string
  /** The byte offset of each unescaped `{m` of the text in the failed source, where the text could be placed there. */
  private spelled: Map<number, number> | null = null

  constructor(failed: Check, openers: ParsedOpeners, locator: TextLocator, text: TextNode, mark: string) {
    this.failed = failed
    this.openers = openers
    this.locator = locator
    this.text = text
    this.mark = mark
    this.value = text.value
    this.opener = `${OPEN_BRACE}${mark}`
    this.closer = `${mark}}`
  }

  walk(starts: readonly number[], later: Escape[], active = false): boolean {
    let reach = active ? this.scan(0, later) : -1
    for (const at of starts) if (at + 2 > reach) reach = this.scan(at + 2, later)
    return reach === this.value.length
  }

  /** Escapes the closers from `from` on up to the first opening `{m`; returns where the scan stopped. */
  private scan(from: number, later: Escape[]): number {
    const value = this.value
    for (let k = from; k + 1 < value.length; k++) {
      if (value.startsWith(this.opener, k) && !isEscaped(this.failed, this.text, k)) {
        if (this.opens(k)) return k
        // C2-I-061: a closer glued to an opener that forms nothing is text.
        k += value.startsWith(this.closer, k + 2) && !isEscaped(this.failed, this.text, k + 2) ? 3 : 1
      } else if (value.startsWith(this.closer, k)) {
        if (!isEscaped(this.failed, this.text, k)) later.push([this.text, k])
        k++
      }
    }
    return value.length
  }

  /** Whether the `{m` at `at` opens a node in the failed parse; true where its place in that source is not known. */
  private opens(at: number): boolean {
    const byte = (this.spelled ??= this.spell()).get(at)
    return byte === undefined || this.openers.opensAt(this.mark, byte)
  }

  private spell(): Map<number, number> {
    const start = this.failed.textStarts.get(this.text)
    const spelled = new Map<number, number>()
    if (start === undefined) return this.locator.spell(this.text, this.opener)
    const wanted: number[] = []
    for (let k = this.value.indexOf(this.opener); k >= 0; k = this.value.indexOf(this.opener, k + 1)) wanted.push(k)
    const bytes = spelledBytes(this.failed.w, this.text, wanted, start.flags)
    const source = this.failed.bytes ??= ENCODER.encode(this.failed.source ?? '')
    const markByte = this.mark.charCodeAt(0)
    bytes.forEach((offset, index) => {
      const byte = start.byte + offset
      // The text was written as spelled here only where its `{m` stands at that byte.
      if (source[byte] === BRACE_OPEN && source[byte + 1] === markByte) spelled.set(wanted[index] ?? -1, byte)
    })
    return spelled
  }
}

/** Locates later direct text children only when a possible opener needs to be checked. */
class TextLocator {
  private readonly failed: Check
  private readonly group: readonly Node[]
  private located: TextStarts | null = null

  constructor(failed: Check, group: readonly Node[]) {
    this.failed = failed
    this.group = group
  }

  spell(text: TextNode, opener: string): Map<number, number> {
    this.located ??= locateTexts(this.failed, this.group, this.failed.source ?? '')
    const found = new Map<number, number>()
    const located = this.located.starts.get(text)
    if (located === undefined) return found
    const [start, escapes] = located
    const source = this.failed.source ?? ''
    let before = 0
    for (let at = text.value.indexOf(opener); at >= 0; at = text.value.indexOf(opener, at + 1)) {
      while (escapes[before] !== undefined && escapes[before]! < at) before++
      const sourceAt = start + at + before
      if (source.startsWith(opener, sourceAt)) found.set(at, this.located.bytes[sourceAt]!)
    }
    return found
  }
}

/** The start bytes of the braced nodes of the failed parse, by mark, read once per round. */
class ParsedOpeners {
  private readonly parsed: DocumentNode | null
  private starts: Map<string, Set<number>> | null = null

  constructor(parsed: DocumentNode | null) {
    this.parsed = parsed
  }

  /** Whether a node of `mark` starts at `byte`; true without a parse to read. */
  opensAt(mark: string, byte: number): boolean {
    if (this.parsed === null) return true
    this.starts ??= this.collect(this.parsed)
    return this.starts.get(mark)?.has(byte) === true
  }

  private collect(parsed: DocumentNode): Map<string, Set<number>> {
    const starts = new Map<string, Set<number>>()
    const pending: Node[] = [...parsed.children]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      const mark = CLOSING_MARKS.get(node.type)
      if (mark !== undefined && node.pos !== undefined) {
        starts.set(mark, (starts.get(mark) ?? new Set<number>()).add(node.pos.startOffset))
      }
      forEachSlot(node, (nodes) => { for (const child of nodes) pending.push(child) })
    }
    return starts
  }
}

/**
 * C2-W-125, case one: before an escaped `{m` that took the closer of its owner, each earlier unescaped `{m` of that text
 * takes the same closer once the one behind it is escaped, so the round escapes them all, back to the nearest unescaped
 * `m}`, which would close them instead (carve-js#6499). A brace of another sort ends the run as well: the single rounds
 * ask for that brace next, and what they ask for with it depends on it (carve#8709).
 */
export function earlierOpeners(failed: Check): Escape[] {
  const byText = new Map<TextNode, number[]>()
  for (const [text, at] of failed.ownerOpeners) byText.set(text, [...(byText.get(text) ?? []), at])
  const earlier: Escape[] = []
  for (const [text, starts] of byText) {
    const low = new Map<string, number>()
    for (const at of starts.sort((a, b) => b - a)) {
      const mark = text.value.charAt(at + 1)
      if (!BRACED_CLOSER_MARKS.includes(mark) || at >= (low.get(mark) ?? Infinity)) continue
      low.set(mark, scanBack(failed, text, mark, at, earlier))
    }
  }
  return earlier
}

/**
 * Escapes the unescaped `{m` before `at` back to the nearest `m}`, which closes the run, or to a brace of another sort,
 * and returns where the scan stopped. A glued pair (C2-I-061) stops it too: what case one does with it depends on the rounds behind it.
 */
function scanBack(failed: Check, text: TextNode, mark: string, at: number, earlier: Escape[]): number {
  const value = text.value
  for (let k = at - 2; k >= 0; k--) {
    if (value.startsWith(`${mark}}`, k) && !isEscaped(failed, text, k)) return k
    if (value[k] !== OPEN_BRACE || !BRACED_CLOSER_MARKS.includes(value[k + 1] ?? '') || isEscaped(failed, text, k)) continue
    if (value[k + 1] !== mark) return k
    earlier.push([text, k])
  }
  return 0
}
