import type { Node } from '../ast.ts'
import type { ExtensionRenderHost } from './types.ts'

const REPORTERS = new WeakMap<ExtensionRenderHost, (node: Node, message: string) => void>()

export function reportWith(host: ExtensionRenderHost, report: (node: Node, message: string) => void): void {
  REPORTERS.set(host, report)
}

/**
 * Reports, in the render order of the other losses, that a standard renderer writes the core output of its node. The
 * renderer then returns that content alone, which the core places as its own lines.
 */
export function reportCoreOutput(host: ExtensionRenderHost, node: Node, message: string): void {
  REPORTERS.get(host)?.(node, message)
}
