// C2-W-124: a loss is reported at the node that did not read back. Behind a block that a blank line splits or that reads
// back as another one, the comparison of the writer is off by a block and names nodes that the source holds.
import { pushAll } from './arrays.ts'
import { childNodes, type DocumentNode, inlineTitleOf, isInlineParent, type Node, nodeAt } from './ast.ts'
import { TreeKeys } from './ast-json.ts'
import type { Diagnostic } from './diagnostics.ts'
import { INLINE_TYPES } from './write-live-constructs.ts'

const isEmptyText = (node: Node | null): boolean => node?.type === 'text' && node.value === ''

const isText = (node: Node): boolean => node.type === 'text'

const textOf = (node: Node): string => node.type === 'text' ? node.value : ''

/** The text of `nodes` without its blanks. */
const inkOf = (nodes: readonly Node[]): string => nodes.map(textOf).join('').replaceAll(/[ \t\r\n]+/gu, '')

/** Whether `text` is made of `parts`, in which null stands for a text with another value. */
function holdsParts(parts: readonly (string | null)[], text: string): boolean {
  let at = 0
  let isFree = false
  for (const part of parts) {
    if (part === null) isFree = true
    else {
      const found = isFree ? text.indexOf(part, at) : at
      if (found < 0 || !text.startsWith(part, found)) return false
      at = found + part.length
      isFree = false
    }
  }
  return isFree || text.endsWith(parts.at(-1) ?? '')
}

/** `nodes` in runs of texts and of single other nodes. */
function contentRuns(nodes: readonly Node[]): Node[][] {
  const runs: Node[][] = []
  nodes.forEach((node, at) => {
    const before = nodes[at - 1]
    if (isText(node) && before !== undefined && isText(before)) runs.at(-1)?.push(node)
    else runs.push([node])
  })
  return runs
}

/** A node of the tree, its path, and the node of the source in its place. */
interface Pair { readonly own: Node, readonly path: string, readonly back: Node }

/** The reports of a write by the nodes that hold them. */
class Reports {
  private readonly below = new Set<string>()
  private readonly lost = new Set<string>()

  constructor(diagnostics: readonly Diagnostic[]) {
    for (const { code, path = '' } of diagnostics) {
      if (code === 'structure-unspellable') this.lost.add(path)
      for (let end = path.length; end >= 0; end = end === 0 ? -1 : path.lastIndexOf('/', end - 1)) {
        this.below.add(path.slice(0, end))
      }
    }
  }

  /** Whether the node at `path`, or one in it, is reported. */
  has(path: string): boolean {
    return this.below.has(path)
  }

  /** Whether the node at `path` is reported as a whole. */
  isLost(path: string): boolean {
    return this.lost.has(path)
  }
}

/** Finds the blocks that stand in front of and behind the lost ones of their parent. */
class StandingBlocks {
  readonly paths = new Set<string>()
  /** The paths of blocks that lose some of their own nodes only, each with a report. */
  readonly shells = new Set<string>()
  private readonly keys = new TreeKeys()
  private readonly reports: Reports

  constructor(reports: Reports) {
    this.reports = reports
  }

  private isSame(own: Node | undefined, back: Node | undefined): boolean {
    return own !== undefined && own.type === back?.type && back !== undefined && this.keys.key(own) === this.keys.key(back)
  }

  /** Whether the source holds `own` without those of its nodes that are reported as a whole. */
  private isShell({ own, path, back }: Pair): boolean {
    if (!this.reports.isLost(path)) return false
    const leftIn = (nodes: readonly Node[], step: string): readonly Node[] => {
      let isGone = false
      return nodes.filter((node, at) => {
        // Empty texts side by side are one text, which the first of them names.
        isGone = this.reports.isLost(`${path}/${step}/${at}`) || (isGone && isEmptyText(node) && isEmptyText(nodes[at - 1] ?? null))
        return !isGone
      })
    }
    const [nodes, title] = [childNodes(own), inlineTitleOf(own) ?? []]
    const [left, leftTitle] = [leftIn(nodes, 'children'), leftIn(title, 'title')]
    const isWhole = left.length + leftTitle.length === nodes.length + title.length
    const shell = { ...own, children: left, ...title.length > 0 ? { title: leftTitle } : {} } as Node
    return (!isWhole && this.isSame(shell, back)) || this.losesBlanks({ own: shell, path, back }, nodes)
  }

  /** Whether `back` holds `own` but for blanks of texts whose value is reported. `nodes` are the nodes of `own` in the tree. */
  private losesBlanks({ own, path, back }: Pair, nodes: readonly Node[]): boolean {
    const changed = new Set(nodes.filter((node, at) => node.type === 'text' && this.reports.has(`${path}/children/${at}/value`)))
    if (changed.size === 0 || own.type !== back.type) return false
    const runs = contentRuns(childNodes(own)).filter((run) => inkOf(run) !== '' || !run.some((node) => changed.has(node)))
    const others = contentRuns(childNodes(back))
    return runs.length === others.length && this.isSame({ ...own, children: [] } as Node, { ...back, children: [] } as Node) &&
      runs.every((run, at) => {
        const other = others[at] ?? []
        return run.some((node) => changed.has(node)) ? other.every(isText) && inkOf(run) === inkOf(other) &&
          holdsParts(run.map((node) => changed.has(node) ? null : textOf(node)), other.map(textOf).join(''))
          : this.isSame({ ...own, children: run } as Node, { ...own, children: other } as Node)
      })
  }

  /** Notes the shells among `nodes` in front of the first one that `read`, which has another length, does not hold. */
  private addShells(nodes: readonly Node[], read: readonly Node[], pathOf: (at: number) => string): void {
    for (const [at, own] of nodes.entries()) {
      const back = read[at]
      if (back === undefined) return
      if (this.isShell({ own, path: pathOf(at), back })) this.shells.add(pathOf(at))
      else if (!this.isSame(own, back)) return
    }
  }

  /** The pairs of blocks below `pair` to look at next. */
  enter({ own, path, back }: Pair): Pair[] {
    const [nodes, read] = [childNodes(own), childNodes(back)]
    // The reports in a row are settled by its columns.
    if (nodes.some(({ type }) => type === 'table_row' || INLINE_TYPES.has(type))) return []
    let [front, end] = [0, 0]
    const least = Math.min(nodes.length, read.length)
    while (end < least && this.isSame(nodes.at(-1 - end), read.at(-1 - end))) end++
    while (front < least - end && this.isSame(nodes[front], read[front])) front++
    const last = nodes.length - end
    const pathOf = (at: number): string => `${path}/children/${at}`
    const between = nodes.slice(front, last).map((_, at) => pathOf(front + at))
    // Where all of them read back, the loss is one that this comparison does not see. In a container that is not lost itself
    // some nodes can have no report but one of those behind it.
    const isOpen = (node: Node, place: string): boolean => !isInlineParent(node) && !this.reports.isLost(place)
    const isShift = nodes.length !== read.length && between.some((place, at) => isOpen(nodes[front + at] ?? own, place))
    if (isShift || !between.some((place) => this.reports.has(place))) return []
    nodes.forEach((_, at) => { if ((at < front || at >= last) && this.reports.has(pathOf(at))) this.paths.add(pathOf(at)) })
    if (nodes.length !== read.length) {
      this.addShells(nodes.slice(front, last), read.slice(front), (at) => pathOf(front + at))
      return []
    }
    return nodes.slice(front, last).flatMap((node, at): Pair[] => {
      const other = read[front + at]
      if (other?.type !== node.type) return []
      const pair = { own: node, path: pathOf(front + at), back: other }
      if (this.isShell(pair)) this.shells.add(pair.path)
      return [pair]
    })
  }
}

/** Whether `path` is that of a node at one of `places`, or in it. */
function isIn(places: ReadonlySet<string>, path: string): boolean {
  for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) if (places.has(path.slice(0, end))) return true
  return false
}

/** `diagnostics` of a write of `document` without those of blocks that `read()`, the tree of its source, holds unchanged. */
export function withoutStandingBlocks(document: DocumentNode, diagnostics: Diagnostic[], read: () => DocumentNode): Diagnostic[] {
  if (diagnostics.length < 2) return diagnostics
  const blocks = new StandingBlocks(new Reports(diagnostics))
  const pending: Pair[] = [{ own: document, path: '', back: read() }]
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) pushAll(pending, blocks.enter(pair))
  if (blocks.paths.size + blocks.shells.size === 0) return diagnostics
  // An empty text and the fields that the source cannot show are no part of the comparison.
  return diagnostics.filter(({ code, path }) => path === undefined || !(isIn(blocks.paths, path)
    ? code === 'structure-unspellable' ? !isEmptyText(nodeAt(document, path)) : path.endsWith('/value')
    : code === 'structure-unspellable' && blocks.shells.has(path)))
}
