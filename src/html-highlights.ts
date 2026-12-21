// Diff views can visit an authored fence in several passes. Each pass counts
// emissions independently because a renderer can select the same block twice.
import { type CodeBlockNode, forEachSlot, type Node } from './ast.ts'
import type { Step } from './diff-align.ts'
import { CarveOptionError, type CodeBlockRenderer } from './options.ts'
import { DeferredOutput } from './html-placement.ts'
import { escapeText } from './html-attributes.ts'

type Code = Parameters<CodeBlockRenderer>[0]
const authored = new WeakMap<Code, Node>()
const passes = new WeakMap<CodeBlockRenderer, () => CodeBlockRenderer>()

export function rememberFence(inner: Code, source: Node): void {
  authored.set(inner, source)
}

export function highlightPass(render: CodeBlockRenderer): CodeBlockRenderer {
  return passes.get(render)?.() ?? render
}

function codeBlocks(root: Node): CodeBlockNode[] {
  const pending = [root]
  const blocks: CodeBlockNode[] = []
  for (const node of pending) {
    if (node.type === 'code_block') blocks.push(node)
    forEachSlot(node, parts => { for (const part of parts) pending.push(part) })
  }
  return blocks
}

function alignedFences(steps: readonly Step<Node>[]): WeakMap<Code | Node, Node> {
  const pairs = new WeakMap<Code | Node, Node>()
  for (const { kind, old, next } of steps) {
    if (kind !== 'same' || !old || !next) continue
    const before = codeBlocks(old)
    if (!before.length) continue
    const after = codeBlocks(next)
    for (const [at, block] of before.entries()) {
      const other = after[at]
      if (other) pairs.set(block, other)
    }
  }
  return pairs
}

// A comparison pass must not call a stateful host. Assign a block slot to
// each occurrence, then invoke callbacks only in the emitted diff's order.
export class DiffHighlights {
  private readonly output = new DeferredOutput(true)
  private readonly paired: WeakMap<Code | Node, Node>
  readonly live: CodeBlockRenderer
  readonly deleted: CodeBlockRenderer

  constructor(render: CodeBlockRenderer, steps: readonly Step<Node>[], inert: (html: string) => string) {
    this.paired = alignedFences(steps)
    this.live = this.channel(render)
    this.deleted = this.channel(render, inert)
  }

  private channel(render: CodeBlockRenderer, inert?: (html: string) => string): CodeBlockRenderer {
    const slots = new WeakMap<Code | Node, string[]>()
    const pass = (): CodeBlockRenderer => {
      const visits = new WeakMap<Code | Node, number>()
      return (node, html) => {
        const origin = authored.get(node) ?? node
        const key = this.paired.get(origin) ?? origin
        const index = visits.get(key) ?? 0
        visits.set(key, index + 1)
        const values = slots.get(key) ?? []
        if (!slots.has(key)) slots.set(key, values)
        return values[index] ??= this.output.add(() => highlight(render, node, html, inert))
      }
    }
    const callback = pass()
    passes.set(callback, pass)
    return callback
  }

  fill(html: string): string {
    return this.output.fill(html)
  }
}

function highlight(render: CodeBlockRenderer, node: Code, html: string, inert?: (html: string) => string): string {
  const value = render(node, html)
  if (value === undefined || value === null) return inert ? inert(html) : html
  if (typeof value !== 'string') throw new CarveOptionError('codeBlockRenderer', 'returned a value that is neither text nor nothing')
  return inert ? escapeText(value) : value
}
