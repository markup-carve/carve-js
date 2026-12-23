// The source that the 0.2 engine reads as prose, for a rewrite that must leave code, comments, destinations and attributes alone.
import { forEachSlot, type FootnoteNode, type LinkNode, type Node } from '../../src/ast.ts'
import { parseWithLayoutForLint } from '../../src/api.ts'
import { unitBytes } from '../../src/positions.ts'

export type Range = [start: number, end: number]

/** A link whose text is the key of a definition: `key` goes into the empty label before `labelEnd` when the text changes. */
export interface KeyedText {
  start: number
  labelEnd: number
  key: string
}

/** A footnote that no reference reaches, so the HTML does not show it. */
export interface UnusedNote {
  start: number
  end: number
  key: string
  /** An earlier footnote has the same key, so no reference can show this one. */
  shadowed: boolean
}

/** Offsets are UTF-16 and everything stands in source order. */
export interface Prose {
  /** Disjoint, and not adjacent. */
  ranges: Range[]
  keyed: KeyedText[]
  unusedNotes: UnusedNote[]
}

class ProseReader {
  private readonly src: string
  private readonly units: readonly number[]
  private readonly ranges: Range[] = []
  private readonly keyed: KeyedText[] = []
  private readonly notes: FootnoteNode[] = []
  /** The footnote keys referenced in the body, and in each footnote. */
  private readonly references = new Map<FootnoteNode | null, string[]>()
  private readonly definitions = new Set<string>()

  constructor(src: string) {
    this.src = src
    this.units = byteTable(src)
  }

  read(tree: Node, joined: Iterable<readonly { start: number, end: number }[]>): Prose {
    this.collectDefinitions(tree)
    this.walk(tree)
    // The text of a continued cell has no position, only the pieces of source it was joined from.
    for (const pieces of joined) for (const { start, end } of pieces) this.ranges.push([start, end])
    return { ranges: merged(this.ranges), keyed: this.keyed.sort((a, b) => a.start - b.start), unusedNotes: this.unused() }
  }

  private unit(byte: number): number {
    return this.units[byte] ?? this.src.length
  }

  private collectDefinitions(tree: Node): void {
    const stack = [tree]
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
      if (node.type === 'link_reference_definition') this.definitions.add(node.key)
      forEachSlot(node, (nodes) => { for (const child of nodes) stack.push(child) })
    }
  }

  private walk(tree: Node): void {
    const stack: [node: Node, note: FootnoteNode | null][] = [[tree, null]]
    for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
      const [node, owner] = entry
      const { pos } = node
      if (pos !== undefined && (node.type === 'text' || node.type === 'smart_punctuation')) {
        this.ranges.push([this.unit(pos.startOffset), this.unit(pos.endOffset)])
      }
      if (node.type === 'footnote_ref') this.refer(owner, node.key)
      if (node.type === 'link' && !this.readsText(node)) continue
      const note = node.type === 'footnote' ? node : owner
      if (node.type === 'footnote') this.notes.push(node)
      // The title of a code fence is literal.
      const literalTitle = node.type === 'code_block'
      forEachSlot(node, (nodes, step) => {
        if (!literalTitle || step !== 'title') for (const child of nodes) stack.push([child, note])
      })
    }
  }

  private refer(owner: FootnoteNode | null, key: string): void {
    const keys = this.references.get(owner)
    if (keys === undefined) this.references.set(owner, [key])
    else keys.push(key)
  }

  /** Whether the text of `link` may change. Where it is the key of a definition too, that needs a label of its own. */
  private readsText(link: LinkNode): boolean {
    if (link.refForm === undefined) return true
    // U-113: a reference without a definition is written out as it stands.
    if (link.href === undefined || link.refForm === 'shortcut') return false
    // The heading that a key names changes along with the text.
    if (link.refForm === 'full' || !this.definitions.has(link.key ?? '')) return true
    const last = link.children.at(-1)?.pos
    if (link.pos === undefined || last === undefined) return false
    const start = this.unit(link.pos.startOffset) + 1
    const end = this.unit(last.endOffset)
    const key = this.src.slice(start, end)
    if (!this.src.startsWith('][]', end) || /[[\]]/u.test(key)) return false
    this.keyed.push({ start, labelEnd: end + 2, key })
    return true
  }

  private unused(): UnusedNote[] {
    const reached = new Set<string>()
    const pending = [...this.references.get(null) ?? []]
    const byKey = new Map<string, FootnoteNode>()
    for (const note of this.notes.sort((a, b) => (a.pos?.startOffset ?? 0) - (b.pos?.startOffset ?? 0))) {
      if (!byKey.has(note.key)) byKey.set(note.key, note)
    }
    for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
      if (reached.has(key)) continue
      reached.add(key)
      const note = byKey.get(key)
      if (note !== undefined) for (const inner of this.references.get(note) ?? []) pending.push(inner)
    }
    const unused: UnusedNote[] = []
    for (const note of this.notes) {
      const { key, pos } = note
      const shadowed = byKey.get(key) !== note
      if (pos === undefined || !shadowed && reached.has(key)) continue
      unused.push({ start: this.unit(pos.startOffset), end: this.unit(pos.endOffset), key, shadowed })
    }
    return unused
  }
}

/** Reads what of `src` is prose. */
export function prose02(src: string): Prose {
  const { tree, joined } = parseWithLayoutForLint(src, undefined, false, false)
  return new ProseReader(src).read(tree, joined.values())
}

function merged(ranges: Range[]): Range[] {
  const out: Range[] = []
  for (const [start, end] of ranges.sort(([a], [b]) => a - b)) {
    const last = out.at(-1)
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end)
    else out.push([start, end])
  }
  return out
}

/** The UTF-16 offset of every UTF-8 offset of `src` at which a character starts, one entry past the end. */
function byteTable(src: string): number[] {
  const table: number[] = []
  let byte = 0
  for (let unit = 0; unit < src.length; unit++) {
    table[byte] = unit
    byte += unitBytes(src, unit)
  }
  table[byte] = src.length
  return table
}
