// C2-W-088: the rounds of a kind rescue that walk over literal braces, read off the rounds before.
import type { Node, TextNode } from './ast.ts'
import type { Check } from './write-check-state.ts'
import type { Writer } from './write-state.ts'
import { OPEN_BRACE } from './write-tables.ts'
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

/** The rounds in a row that have to ask for content braces of the same nodes. */
const BRACE_ROUNDS = 3

/** Offsets by text node. */
class Places {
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
}

/** The last rounds of a kind rescue that asked for escapes alone, and the walk they foretell. */
export class RoundHistory {
  private roots: (readonly Node[])[] = []
  private readonly w: Writer

  constructor(w: Writer) {
    this.w = w
  }

  clear(): void {
    this.roots = []
  }

  push(failed: Check): void {
    if (failed.escapes.length === 0 || failed.forms.length + failed.retracted.length > 0) {
      this.clear()
      return
    }
    const roots = braceRoots(failed)
    this.roots = roots === null ? [] : [...this.roots.slice(1 - BRACE_ROUNDS), roots]
  }

  /** The walk that the last pushed round continues, with that round as its first. */
  walk(): Walk | null {
    const [first, ...others] = this.roots
    if (first === undefined || this.roots.length < BRACE_ROUNDS) return null
    if (!others.every((roots) => roots.length === first.length && roots.every((root, at) => root === first[at]))) return null
    const lists = first.map((root) => contentBraces(this.w, root))
    const seen = new Places([])
    for (const list of lists) for (const brace of list) if (!seen.add(brace)) return null
    return { phases: [lists], rounds: shortest([lists]) }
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
