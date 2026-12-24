// The spellings of links during one comparison: the checks of a group ask for the same link once per level around it.
import type { LinkNode, Node, TextNode } from './ast.ts'
import type { Writer } from './write-state.ts'

type SpellingWriter = Pick<Writer, 'linkSpellings' | 'escapeTrace'>

/** Bounds the characters kept by a comparison and the probes inside it; a link past it is written each time. */
const MAX_SPELLING_CHARS = 1 << 22

/** The links written so far, by the flags of their content, with the writer unchanged since. */
export class LinkSpellings {
  /** Counts the escapes and forms placed and the parses asked for: a link that did one while it was written is not kept. */
  changes = 0
  readonly #byFlags = new Map<number, Map<LinkNode, string>>()
  readonly #total: { chars: number }
  #own = 0

  constructor(around: LinkSpellings | null) {
    this.#total = around === null ? { chars: 0 } : around.#total
  }

  get(node: LinkNode, flags: number): string | undefined {
    return this.#byFlags.get(flags)?.get(node)
  }

  keep(node: LinkNode, flags: number, spelled: string): void {
    if (this.#total.chars + spelled.length > MAX_SPELLING_CHARS) return
    this.#total.chars += spelled.length
    this.#own += spelled.length
    const links = this.#byFlags.get(flags) ?? new Map<LinkNode, string>()
    links.set(node, spelled)
    this.#byFlags.set(flags, links)
  }

  noteParse(): void {
    this.changes++
  }

  drop(): void {
    this.changes++
    this.#byFlags.clear()
    this.#total.chars -= this.#own
    this.#own = 0
  }
}

/**
 * Runs a comparison of `w`; `around` is what the comparison it is a probe of keeps. Trap: `run` may change what a
 * spelling reads only through the setters below.
 */
export function withLinkSpellings<T>(w: Pick<Writer, 'linkSpellings'>, around: LinkSpellings | null, run: () => T): T {
  const outer = w.linkSpellings
  const kept = new LinkSpellings(around)
  w.linkSpellings = kept
  try {
    return run()
  } finally {
    kept.drop()
    w.linkSpellings = outer
  }
}

/**
 * The kept spelling of `node` with its content under `flags`, or that of `write`. C2-W-133: a spelling that asked for a
 * parse is written each time, since the parse can be charged again.
 */
export function spelledLink(w: SpellingWriter, node: LinkNode, flags: number, write: () => string): string {
  const kept = w.linkSpellings
  if (kept === null || w.escapeTrace !== null) return write()
  const known = kept.get(node, flags)
  if (known !== undefined) return known
  const { changes } = kept
  const spelled = write()
  if (kept.changes === changes) kept.keep(node, flags, spelled)
  return spelled
}

export function setEscapes(w: Pick<Writer, 'escapes' | 'linkSpellings'>, node: TextNode, offsets: number[]): void {
  w.escapes.set(node, offsets)
  w.linkSpellings?.drop()
}

export function setBracedForm(w: Pick<Writer, 'forms' | 'linkSpellings'>, node: Node): void {
  if (w.forms.get(node) === 1) return
  w.forms.set(node, 1)
  w.linkSpellings?.drop()
}

export function braceAnyway(w: Pick<Writer, 'bracedAnyway' | 'linkSpellings'>, node: Node): void {
  if (w.bracedAnyway.has(node)) return
  w.bracedAnyway.add(node)
  w.linkSpellings?.drop()
}
