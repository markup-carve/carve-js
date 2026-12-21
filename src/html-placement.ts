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

  private readonly groups: (() => string)[] = []

  group(allocate: () => string): string {
    let value: string | undefined
    const reserve = (): string => value ??= allocate()
    this.groups.push(reserve)
    return this.add(reserve)
  }

  // An immediate public ID must follow controls already encountered.
  reserveGroups(): void {
    for (const reserve of this.groups) reserve()
    this.groups.length = 0
  }

  add(call: () => string): string {
    const index = this.calls.push(call) - 1
    return this.prefix + String(index).padStart(10, '0')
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
      out += value + part.slice(10)
    }
    return out
  }
}
