// C2-W-112: code spans with nothing between them have no spelling, so their content is written as one span. Beside that loss
// the writer leaves the texts of the block without some of their escapes. A tree with the spans joined has no such loss.
import { type CodeNode, type DocumentNode, forEachSlot, isQualifiedExtension, type Node } from './ast.ts'
import { spliceAll } from './arrays.ts'
import { type Diagnostic, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { joinsNextCode } from './write-code-span.ts'
import { type LeavingOut, MovedLists, owned } from './write-moved-lists.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { isWrittenSlot } from './write-source-places.ts'
import { lossOf } from './write-state.ts'
import type { WriteOptions, WriteOutput } from './write.ts'

/** Whether the writer writes the slot `step` of `node`. The source of an extension stands for all of it. */
export function writesSlotOf(node: Node, step: string): boolean {
  if (!isQualifiedExtension(node)) return isWrittenSlot(node, step)
  return node.source === undefined && step === (node.fallback === undefined ? 'children' : 'fallback')
}

/** A value that a span shows as it is. Empty values and those with a line end are reported by what they read as. */
const PLAIN = /^[^\r\n]+$/u

/** The spans of `nodes` from `from` on that stand side by side, or none where `nodes[from]` is no such span. */
function runAt(nodes: readonly Node[], from: number): CodeNode[] {
  const spans: CodeNode[] = []
  for (let at = from; at === from || joinsNextCode(nodes, at - 1); at++) {
    const node = nodes[at]
    if (node?.type !== 'code') return []
    spans.push(node)
  }
  return spans
}

/** Whether `spans` are written as one, and none of them has a loss of its own. */
function isJoinable(spans: readonly CodeNode[]): boolean {
  return spans.length > 1 && spans.every(({ value }) => PLAIN.test(value)) &&
    spans.slice(0, -1).every(({ attrs, lang }) => attrs === undefined && lang === undefined)
}

/** One span for all of `spans`. An attribute block behind the last one stands behind it. */
function joined(spans: readonly CodeNode[]): CodeNode {
  const { attrs, lang } = spans.at(-1) ?? {}
  const value = spans.map((span) => span.value).join('')
  return { type: 'code', ...spans[0], value, ...(attrs === undefined ? {} : { attrs }), ...(lang === undefined ? {} : { lang }) }
}

/** A copy of a tree in which one code span stands for each run of them. */
class JoinedCode {
  readonly document: DocumentNode
  readonly lists = new MovedLists()
  private readonly source: DocumentNode
  /** The paths of the spans behind the first of each run. */
  private readonly lost = new Set<string>()
  /** The paths of the first span of each run. */
  readonly first = new Set<string>()
  /** The paths of the attributes that the first span of a run has from the last one. */
  private readonly moved = new Set<string>()

  /** Whether the tree holds a run. */
  get hasRuns(): boolean {
    return this.lost.size > 0
  }

  constructor(source: DocumentNode) {
    this.source = source
    this.document = copySlotTree(source)
    this.enter(this.document, '')
  }

  private enter(node: Node, path: string): void {
    forEachSlot(node, (nodes, step, single) => {
      if (!writesSlotOf(node, step)) return
      const slot = `${path}/${step}`
      nodes.forEach((child, at) => { this.enter(child, single ? slot : `${slot}/${at}`) })
      this.join(nodes, slot)
    }, undefined, this.document.extensions)
  }

  private join(nodes: readonly Node[], slot: string): void {
    if (!nodes.some((_, at) => joinsNextCode(nodes, at))) return
    const kept: Node[] = []
    const steps: string[] = []
    for (let at = 0; at < nodes.length;) {
      const spans = runAt(nodes, at)
      const end = at + Math.max(1, spans.length)
      if (isJoinable(spans)) {
        kept.push(joined(spans))
        steps.push(`${at}`)
        this.first.add(`${slot}/${at}`)
        this.moved.add(`${slot}/${at}/attrs`).add(`${slot}/${at}/lang`)
        while (++at < end) this.lost.add(`${slot}/${at}`)
      } else {
        for (const node of nodes.slice(at, end)) {
          kept.push(node)
          steps.push(`${at++}`)
        }
      }
    }
    if (kept.length === nodes.length) return
    spliceAll(owned(nodes), 0, nodes.length, kept)
    this.lists.add(nodes, slot, steps)
  }

  /** Whether a loss at `path` is that of an attribute of the last span of a run, which is reported as a whole. */
  private isMoved(path: string): boolean {
    for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) if (this.moved.has(path.slice(0, end))) return true
    return false
  }

  /** `diagnostics` of the copy at the paths of the source tree, with the loss of each joined span. */
  losses(diagnostics: readonly Diagnostic[]): Diagnostic[] {
    const kept = diagnostics.filter((entry) => {
      if (entry.path === undefined) return true
      entry.path = this.lists.sourcePath(this.document, entry.path)
      return !this.isMoved(entry.path)
    })
    walkPlaces(this.source, (frame, ordinal) => {
      if (frame.node.type !== 'code') return
      const place = placeOf(frame, ordinal)
      if (!this.lost.has(place.pointer)) return
      const entry = lossOf(frame.node, null)
      placeAt(entry, frame.node, place, '')
      kept.push(entry)
    })
    return inDocumentOrder(this.source, kept)
  }
}

/**
 * Writes `document` with `write` as a tree with one span for each run of code spans, or undefined where it holds none. `first`
 * has the paths of the spans that the others are written into.
 */
export function withJoinedCode<T extends LeavingOut & { output: WriteOutput }>(document: DocumentNode, options: WriteOptions | undefined,
  write: (document: DocumentNode, options: WriteOptions | undefined) => T): T & { first: ReadonlySet<string> } | undefined {
  const code = new JoinedCode(document)
  if (!code.hasRuns) return undefined
  const written = code.lists.located(code.document, write(code.document, code.lists.options(options)))
  return { ...written, first: code.first, output: { ...written.output, diagnostics: code.losses(written.output.diagnostics) } }
}
