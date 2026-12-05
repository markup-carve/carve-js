import { cloneTree, type DocumentNode } from './ast.ts'
import { parse, render } from './api.ts'
import { CarveOptionError, type ParseOptions, type RenderOptions } from './options.ts'

export interface StreamingSnapshot {
  readonly tree: DocumentNode
  readonly html: string
  readonly changed: readonly number[]
}

export interface StreamingSession {
  append(chunk: string | Uint8Array): StreamingSnapshot
  snapshot(): StreamingSnapshot
  finish(): StreamingSnapshot
}

export type StreamingOptions = ParseOptions & RenderOptions

function appendBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const result = new Uint8Array(left.length + right.length)
  result.set(left)
  result.set(right, left.length)
  return result
}

function blockValues(tree: DocumentNode, options: StreamingOptions): string[] {
  return tree.children.map(child => {
    const isolated = { ...cloneTree(tree), children: [cloneTree(child)] }
    let html = ''
    try { html = render(isolated, options) } catch { /* The full document still supplies the HTML. */ }
    return JSON.stringify([child, html])
  })
}

function changedIndexes(before: readonly string[], after: readonly string[]): number[] {
  const changed: number[] = []
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    if (before[index] !== after[index]) changed.push(index)
  }
  return changed
}

/** An append-only parse and render session. */
export function createStreamingSession(options: StreamingOptions = {}): StreamingSession {
  const { positions, ...renderOptions } = options
  const parseOptions: ParseOptions = {
    ...(options.extensions === undefined ? {} : { extensions: options.extensions }),
    ...(options.includes === undefined ? {} : { includes: options.includes }),
    ...(options.headingIds === undefined ? {} : { headingIds: options.headingIds }),
    ...(positions === undefined ? {} : { positions }),
  }
  let bytes: Uint8Array = new Uint8Array(0)
  let closed = false
  let tree = parse(bytes, parseOptions)
  let html = render(bytes, renderOptions)
  let blocks = blockValues(tree, renderOptions)
  const current = (): StreamingSnapshot => ({ tree, html, changed: [] })
  return {
    append(chunk) {
      if (closed) throw new CarveOptionError('session', 'already finished')
      bytes = appendBytes(bytes, typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk)
      const nextTree = parse(bytes, parseOptions)
      const nextHtml = render(bytes, renderOptions)
      const nextBlocks = blockValues(nextTree, renderOptions)
      const changed = changedIndexes(blocks, nextBlocks)
      tree = nextTree
      html = nextHtml
      blocks = nextBlocks
      return { tree, html, changed }
    },
    snapshot: current,
    finish() { closed = true; bytes = new Uint8Array(0); blocks = []; return current() },
  }
}
