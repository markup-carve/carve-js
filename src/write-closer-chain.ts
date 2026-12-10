// C2-W-088: the chain of later braced closers that one repeated round of the kind rescue escapes (carve#8014, carve#8023).
import { forEachSlot, type DocumentNode, type Node, type TextNode } from './ast.ts'
import { CLOSING_MARKS } from './write-check-openers.ts'
import type { Check } from './write-check-state.ts'
import { isEscaped } from './write-compare-values.ts'
import { spelledBytes } from './write-inline-text.ts'

type Escape = [TextNode, number]

const OPEN_BRACE = 0x7b
const CLOSE_BRACE = 0x7d
const BRACED_MARKS: ReadonlySet<string> = new Set([...CLOSING_MARKS.values()].filter((mark) => mark !== ']'))
const ENCODER = new TextEncoder()

/**
 * Behind an escaped braced closer `m}`, each later `m}` of its text node ends the same node early once the one before
 * it is escaped, so the round escapes them all, up to the first `{m` of that text that opens a node in the failed parse.
 */
export function laterClosers(failed: Check, parsed: DocumentNode | null): Escape[] {
  const chains = new Map<TextNode, Map<string, number[]>>()
  for (const [text, at] of failed.closers) {
    const mark = text.value.charAt(at)
    if (text.value.charCodeAt(at + 1) !== CLOSE_BRACE || !BRACED_MARKS.has(mark)) continue
    const byMark = chains.get(text) ?? new Map<string, number[]>()
    chains.set(text, byMark)
    byMark.set(mark, [...(byMark.get(mark) ?? []), at])
  }
  const openers = new ParsedOpeners(parsed)
  const later: Escape[] = []
  for (const [text, byMark] of chains) {
    for (const [mark, starts] of byMark) new Chain(failed, openers, text, mark).walk(starts.sort((a, b) => a - b), later)
  }
  return later
}

/** The chains of one mark in one text node: each from an escaped closer up to the first `{m` that opens a node. */
class Chain {
  private readonly failed: Check
  private readonly openers: ParsedOpeners
  private readonly text: TextNode
  private readonly mark: string
  private readonly value: string
  private readonly opener: string
  private readonly closer: string
  /** The byte offset of each unescaped `{m` of the text in the failed source, where the text could be placed there. */
  private spelled: Map<number, number> | null = null

  constructor(failed: Check, openers: ParsedOpeners, text: TextNode, mark: string) {
    this.failed = failed
    this.openers = openers
    this.text = text
    this.mark = mark
    this.value = text.value
    this.opener = `{${mark}`
    this.closer = `${mark}}`
  }

  walk(starts: readonly number[], later: Escape[]): void {
    let reach = -1
    for (const at of starts) if (at + 2 > reach) reach = this.scan(at + 2, later)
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
    if (start === undefined) return spelled
    const wanted: number[] = []
    for (let k = this.value.indexOf(this.opener); k >= 0; k = this.value.indexOf(this.opener, k + 1)) wanted.push(k)
    const bytes = spelledBytes(this.failed.w, this.text, wanted, start.flags)
    const source = this.failed.bytes ??= ENCODER.encode(this.failed.source ?? '')
    const markByte = this.mark.charCodeAt(0)
    bytes.forEach((offset, index) => {
      const byte = start.byte + offset
      // The text was written as spelled here only where its `{m` stands at that byte.
      if (source[byte] === OPEN_BRACE && source[byte + 1] === markByte) spelled.set(wanted[index] ?? -1, byte)
    })
    return spelled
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
