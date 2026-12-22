// A placement directive can precede the last renderer that decides which notes survive.
import type { Findings } from './diagnostics.ts'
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

// A segment may move before a sibling after the writer has already
// collected its diagnostics. Keep node and entry positions together.
export class SegmentLosses {
  private readonly saved: Findings
  private readonly target: Findings
  private readonly start: number
  private at = 0

  constructor(target: Findings, start: number) {
    this.target = target
    this.start = start
    this.saved = { entries: target.entries.splice(start), nodes: target.nodes.splice(start) }
  }

  emit(until = Infinity): void {
    while (this.at < this.saved.entries.length && this.start + this.at < until) {
      const entry = this.saved.entries[this.at]
      if (entry) {
        this.target.entries.push(entry)
        this.target.nodes.push(this.saved.nodes[this.at] ?? null)
      }
      this.at++
    }
  }
}

export function outputKey(): string {
  return '9' + (globalThis.crypto?.getRandomValues?.(new Uint32Array(4)) ??
    Uint32Array.from({ length: 4 }, () => Math.random() * 2 ** 32)).join('')
}

// Keep deferred blocks and code calls private to the writer. Shared fragments
// reuse each result, so the host sees each callback exactly once (C2-H-206).
export class DeferredOutput {
  private readonly prefix = outputKey()
  private readonly calls: { run: () => string, lossOffset: number }[] = []
  private readonly results = new Map<number, string>()
  private readonly losses: Findings

  constructor(losses: Findings) {
    this.losses = losses
  }

  add(run: () => string): string {
    const index = this.calls.push({ run, lossOffset: this.losses.entries.length }) - 1
    return this.prefix + String(index).padStart(10, '0')
  }

  fill(html: string, losses?: SegmentLosses): string {
    const parts = html.split(this.prefix)
    let out = parts.shift() ?? ''
    for (const part of parts) {
      const index = Number(part.slice(0, 10))
      const call = this.calls[index]
      if (!call) { out += this.prefix + part; continue }
      losses?.emit(call.lossOffset)
      const value = this.results.get(index) ?? call.run()
      this.results.set(index, value)
      out += value + part.slice(10)
    }
    losses?.emit()
    return out
  }
}
