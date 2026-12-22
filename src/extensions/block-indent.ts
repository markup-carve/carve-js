import type { Node } from '../ast.ts'
import type { ContentOutput, OutputNode } from './output.ts'
import type { ExtensionRenderHost } from './types.ts'

// The placement writer supplies one extra indentation step if its last
// reference disappears. Standard renderers write relative to that depth;
// a renderer that reads the public blockDepth is called again if it changes.
interface HostDepth { indent: string, depth: number }
const pending = new WeakMap<ExtensionRenderHost, HostDepth>()
const relative = new WeakSet<ContentOutput>()

export function deferIndent(host: ExtensionRenderHost, indent: string, depth: number): void {
  pending.set(host, { indent, depth })
}

export function blockIndent(host: ExtensionRenderHost): string {
  const { indent, depth } = pending.get(host) ?? { indent: '', depth: host.blockDepth }
  return indent + '  '.repeat(depth)
}

/** Blocks at `extra` steps below the host's own depth. */
export function relativeBlocks(host: ExtensionRenderHost, nodes: readonly Node[], extra = 0): OutputNode {
  const deferred = pending.get(host)
  const content = host.blocks(nodes, (deferred?.depth ?? host.blockDepth) + extra)
  if (deferred && content.type === 'content') relative.add(content)
  return content
}

export function followsHostDepth(content: ContentOutput): boolean {
  return relative.has(content)
}
