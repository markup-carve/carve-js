// A placement directive can precede the last renderer that decides which notes survive.
import type { DirectiveNode } from './ast.ts'

// Keep indentation on generated lines, even when a nested buffer contributes
// to the same output. Literal lines of code and raw HTML carry no marker.
export class DirectiveBody {
  indent = ''
  html = ''
  title?: string
}

export interface NotePlacement {
  node: DirectiveNode
  level: number
  offset: number
  lossStart: number
  positions?: [number, number][]
  deferred?: DeferredOutput
}

// Keep deferred blocks and code calls private to the writer. Shared fragments
// reuse each result, so the host sees each callback exactly once (C2-H-206).
export class DeferredOutput {
  private readonly prefix = '9' + (globalThis.crypto?.getRandomValues?.(new Uint32Array(4)) ??
    Uint32Array.from({ length: 4 }, () => Math.random() * 2 ** 32)).join('')
  private readonly calls: (() => string)[] = []
  private readonly results = new Map<number, string>()

  private readonly groups: { allocate: () => string, value?: string }[] = []
  private reserved = 0

  private readonly block: boolean

  constructor(block = false) {
    this.block = block
    if (block) this.prefix = '<carve-slot-' + this.prefix
  }

  group(allocate: () => string): string {
    const group: { allocate: () => string, value?: string } = { allocate }
    this.groups.push(group)
    return this.add(() => group.value ??= allocate())
  }

  // An immediate public ID must follow controls already encountered.
  reserveGroups(): void {
    while (this.reserved < this.groups.length) {
      const group = this.groups[this.reserved++]
      if (group) group.value ??= group.allocate()
    }
  }

  checkpoint(): readonly [number, number] {
    return [this.groups.length, this.reserved]
  }

  restore([count, reserved]: readonly [number, number] = [0, 0]): void {
    this.groups.length = count
    for (let at = reserved; at < this.reserved && at < count; at++) {
      const group = this.groups[at]
      if (group) delete group.value
    }
    this.reserved = reserved
  }

  add(call: () => string): string {
    const index = this.calls.push(call) - 1
    return this.prefix + String(index).padStart(10, '0') + (this.block ? '>' : '')
  }

  fill(html: string): string {
    const parts = html.split(this.prefix)
    if (parts.length === 1) return html
    let out = parts.shift() ?? ''
    for (const part of parts) {
      const index = Number(part.slice(0, 10))
      const call = this.calls[index]
      if (!call) { out += this.prefix + part; continue }
      const value = this.results.get(index) ?? call()
      this.results.set(index, value)
      out += value + part.slice(this.block ? 11 : 10)
    }
    return out
  }
}
