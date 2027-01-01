// C2-W-117: an empty text beside a text is a part of it (C2-A-161), and any other one has no source. The comparison with the
// parse can stop in front of it, or name its value, which it has none of.
import { type DocumentNode, forEachSlot, isBreak, isInlineParent, type Node } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { INLINE_TYPES } from './write-live-constructs.ts'
import { holdsNothing, writesFallback } from './write-pairs.ts'

/** A node of a run of text, with its path. */
interface Placed {
  readonly node: Node
  readonly path: string
}

const isEmptyText = ({ node }: Placed): boolean => node.type === 'text' && node.value === ''

/** Whether the children of `node` stand in the text around it. */
const joinsText = (node: Node): boolean =>
  node.type === 'small_caps' || (node.type === 'inline_extension' && writesFallback(node))

interface EmptyTexts {
  /** The empty texts without a report, each with the field that is reported, or null for the node. */
  readonly added: ReadonlyMap<string, 'value' | null>
  /** The reports of a value that one of the node replaces. */
  readonly dropped: ReadonlySet<string>
}

class Runs {
  readonly added = new Map<string, 'value' | null>()
  readonly dropped = new Set<string>()
  private readonly named: ReadonlySet<string>
  private readonly lost: ReadonlySet<string>

  constructor(diagnostics: readonly Diagnostic[]) {
    this.named = new Set(diagnostics.flatMap(({ path }) => path === undefined ? [] : [path]))
    this.lost = new Set(diagnostics.flatMap(({ code, path }) => code === 'structure-unspellable' && path !== undefined ? [path] : []))
  }

  /** Whether no report of `path` stands for what is below it. */
  isOpen(path: string, node: Node): boolean {
    return path === '' || isInlineParent(node) || !this.lost.has(path)
  }

  isNamed(path: string): boolean {
    return this.named.has(path)
  }

  /** Settles the texts of `run`, which holds all that is written between two marks or the ends of a block or a title. */
  settle(run: readonly Placed[], isTitle: boolean): void {
    // At an end of a block without content the report of a break, a comment or the block stands for the loss.
    const hasContent = run.some((placed) => isInlineParent(placed.node) ||
      !(isEmptyText(placed) || isBreak(placed.node) || (placed.node.type === 'comment' && !isTitle) || this.lost.has(placed.path)))
    for (let first = 0; first < run.length; first++) {
      let end = first
      for (let text = run[end]; text !== undefined && isEmptyText(text); text = run[end]) end++
      if (end === first) continue
      const [before, behind] = [run[first - 1], run[end]]
      const isInner = before !== undefined && behind !== undefined
      if ((isInner || hasContent) && !this.isText(before) && !this.isText(behind)) {
        this.report(run.slice(first, end), before !== undefined, isInner)
      }
      first = end
    }
  }

  /** A no-break space that is lost is written as a character. */
  private isText(placed: Placed | undefined): boolean {
    return placed?.node.type === 'text' || (placed?.node.type === 'non_breaking_space' && this.lost.has(placed.path))
  }

  /** Reports the first of `texts`, which are one text together. In front of all nodes its value is the loss. */
  private report(texts: readonly Placed[], isBehind: boolean, isInner: boolean): void {
    const isField = ({ node, path }: Placed): boolean =>
      Object.keys(node).some((name) => name !== 'value' && this.named.has(`${path}/${name}`))
    if (texts.some((text) => this.named.has(text.path) || isField(text))) return
    const values = texts.map(({ path }) => `${path}/value`).filter((path) => this.named.has(path))
    const [first] = texts
    if (first === undefined || (values.length > 0 && !isInner)) return
    for (const path of values) this.dropped.add(path)
    this.added.set(first.path, isBehind ? null : 'value')
  }
}

/** The empty texts of `document` whose loss `diagnostics` do not name, or name at the value of one between two nodes. */
export function unreportedEmptyTexts(document: DocumentNode, diagnostics: readonly Diagnostic[]): EmptyTexts {
  const runs = new Runs(diagnostics)
  if (diagnostics.length === 0) return runs
  const visit = ({ node, path }: Placed, run: Placed[] | undefined): void => {
    const isOpen = runs.isOpen(path, node)
    forEachSlot(node, (children, step, single) => {
      // The comparison names the block where an empty text ends its title.
      if (!isOpen && step !== 'title') return
      if (!writesSlotOf(node, step) || runs.isNamed(`${path}/${step}`)) return
      const own: Placed[] = run ?? []
      children.forEach((child, at) => {
        const placed = { node: child, path: single ? `${path}/${step}` : `${path}/${step}/${at}` }
        if (child.type !== 'text' && INLINE_TYPES.has(child.type) && holdsNothing(child)) return
        if (joinsText(child)) visit(placed, own)
        else {
          if (INLINE_TYPES.has(child.type)) own.push(placed)
          if (child.type !== 'text') visit(placed, undefined)
        }
      })
      if (run === undefined) runs.settle(own, step === 'title')
    }, undefined, document.extensions)
  }
  visit({ node: document, path: '' }, undefined)
  return runs
}
