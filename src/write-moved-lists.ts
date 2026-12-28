// The writer can write a copy of a tree in which some lists hold other nodes. Its losses are located in the supplied tree.
import type { DocumentNode, Node } from './ast.ts'
import type { WriteOptions } from './write.ts'

/** `nodes` to write to. The copy of a tree owns its lists. */
export function owned(nodes: readonly Node[]): Node[] {
  return nodes as Node[]
}

/** A write that knows the places of the extensions whose fallback is written for their source. */
export interface LeavingOut {
  stats: { leftOut?: ReadonlySet<string> }
}

/** `written` with the places `refused`, whose sources the written tree lacks, among those that are left out. */
export function withRefused<Written extends LeavingOut>(written: Written, refused: readonly string[]): Written {
  return { ...written, stats: { ...written.stats, leftOut: new Set([...written.stats.leftOut ?? [], ...refused]) } }
}

/** The lists of a copy whose nodes stand at another index, or come from another list, in the source tree. */
export class MovedLists {
  /** For each changed list, the steps that led to its nodes. */
  private readonly steps = new Map<readonly Node[], readonly string[]>()
  /** By the path of such a list in the source tree, the new place of each node. */
  private readonly moved = new Map<string, Map<string, string>>()

  /** Records that each node of `list`, which stands at the path `slot` of the source tree, comes from its step below `slot`. */
  add(list: readonly Node[], slot: string, steps: readonly string[]): void {
    this.steps.set(list, steps)
    this.moved.set(slot, new Map(steps.map((step, at) => [step, `${at}`])))
  }

  stepsOf(list: readonly Node[]): readonly string[] | undefined {
    return this.steps.get(list)
  }

  /** The path in the source tree of `path` in the written tree `document`. */
  sourcePath(document: DocumentNode, path: string): string {
    let at: unknown = document
    let mapped = ''
    for (const token of path.split('/').slice(1)) {
      const steps = Array.isArray(at) ? this.steps.get(at) : undefined
      mapped += `/${steps?.[Number(token)] ?? token}`
      at = typeof at === 'object' && at !== null ? Reflect.get(at, token) : undefined
    }
    return mapped
  }

  /** `written`, whose left out sources stand at the paths of the written tree `document`, with them at those of the source tree. */
  located<Written extends LeavingOut>(document: DocumentNode, written: Written): Written {
    const { leftOut } = written.stats
    if (leftOut === undefined || leftOut.size === 0) return written
    return { ...written, stats: { ...written.stats, leftOut: new Set([...leftOut].map((path) => this.sourcePath(document, path))) } }
  }

  /** The path in the written tree of `path` in the source tree, or null for a node that is not in it. */
  private writtenPath(path: string): string | null {
    let read = ''
    let written = ''
    for (const token of path.split('/').slice(1)) {
      const moved = this.moved.get(read)
      const step = moved === undefined ? token : moved.get(token)
      if (step === undefined) return null
      read += `/${token}`
      written += `/${step}`
    }
    return written
  }

  /** `options` with the layout facts at the paths of the written tree. */
  options(options: WriteOptions | undefined): WriteOptions | undefined {
    const layout = options?.layout
    if (layout === undefined) return options
    const nodes = layout.nodes.flatMap((entry) => {
      const path = this.writtenPath(entry.path)
      if (path === null) return []
      if (entry.wraps === undefined) return [{ ...entry, path }]
      const wraps = entry.wraps.flatMap((wrap) => {
        const place = this.writtenPath(wrap.path)
        return place === null ? [] : [{ ...wrap, path: place }]
      })
      return [{ ...entry, path, wraps }]
    })
    return { ...options, layout: { ...layout, nodes } }
  }
}
