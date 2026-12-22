import type { ExtensionRenderHost } from './types.ts'

// Standard controls reuse an ordinal in several attributes (C2-X-048).
// The writer can fill it in output order without exposing its private slots
// through the public host.nextId callback.
type Allocate = ExtensionRenderHost['nextId']
const pending = new WeakMap<ExtensionRenderHost, Allocate>()

export function deferGroupIds(host: ExtensionRenderHost, allocate: Allocate): void {
  pending.set(host, allocate)
}

export function groupId(host: ExtensionRenderHost, prefix: string, suffixes?: readonly string[]): string {
  const allocate = pending.get(host)
  return allocate ? allocate(prefix, suffixes) : host.nextId(prefix, suffixes)
}
