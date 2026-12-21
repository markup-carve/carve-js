import type { ExtensionRenderHost } from './types.ts'

// The placement writer supplies one extra indentation step if its last
// reference disappears. The host still exposes the numeric block depth.
const pending = new WeakMap<ExtensionRenderHost, string>()

export function deferIndent(host: ExtensionRenderHost, indent: string): void {
  pending.set(host, indent)
}

export function blockIndent(host: ExtensionRenderHost): string {
  return (pending.get(host) ?? '') + '  '.repeat(host.blockDepth)
}
