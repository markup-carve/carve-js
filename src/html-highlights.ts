// Diff views can visit an authored fence in several passes. Each pass counts
// emissions independently because a renderer can select the same block twice.
import { type CodeBlockNode, forEachSlot, type Node } from './ast.ts'
import type { Step } from './diff-align.ts'
import type { CodeBlockRenderer, RenderOptions } from './options.ts'
import { escapeText } from './html-attributes.ts'

type Code = Parameters<CodeBlockRenderer>[0]
type Result = ReturnType<CodeBlockRenderer>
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

export function diffOptions(options: RenderOptions, steps: readonly Step<Node>[]): RenderOptions {
  const render = options?.codeBlockRenderer
  if (typeof render !== 'function') return options
  const paired = alignedFences(steps)
  const results = new WeakMap<Code | Node, Result[]>()
  const pass = (): CodeBlockRenderer => {
    const visits = new WeakMap<Code | Node, number>()
    return (node, html) => {
      const origin = authored.get(node) ?? node
      const key = paired.get(origin) ?? origin
      const index = visits.get(key) ?? 0
      visits.set(key, index + 1)
      const values = results.get(key) ?? []
      if (!results.has(key)) results.set(key, values)
      if (index === values.length) values.push(render(node, html))
      return values[index]
    }
  }
  const callback = pass()
  passes.set(callback, pass)
  return { ...options, codeBlockRenderer: callback }
}

export function deletedHighlight(render: CodeBlockRenderer): CodeBlockRenderer {
  const pass = (): CodeBlockRenderer => {
    const callback = highlightPass(render)
    return (node, html) => {
      const value = callback(node, html)
      return typeof value === 'string' ? escapeText(value) : value
    }
  }
  const callback = pass()
  passes.set(callback, pass)
  return callback
}
