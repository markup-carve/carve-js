// A placement directive can precede the last renderer that decides which notes survive.
import type { DirectiveNode } from './ast.ts'

/** Remember only core line starts. Literal newlines in code and raw HTML never change indentation. */
export class DirectiveBody {
  readonly lines: number[] = []
  html = ''
  title?: string

  indented(): string {
    let result = ''
    let from = 0
    for (const at of this.lines) {
      result += this.html.slice(from, at) + '  '
      from = at
    }
    return result + this.html.slice(from)
  }
}

export interface NotePlacement {
  node: DirectiveNode
  level: number
  offset: number
  body: DirectiveBody
  positions?: [number, number][]
  deferred?: DeferredOutput
}

// C2-H-206 and C2-X-048: code callbacks and generated ordinals follow
// output order. A decimal placeholder also survives attribute escaping and
// prefix mapping. Each slot is filled once across all copies and fragments.
const INDEX_WIDTH = 10

export class DeferredOutput {
  private readonly prefix = '9' + globalThis.crypto.getRandomValues(new Uint32Array(4)).join('')
  private readonly calls: (() => string)[] = []
  private readonly results = new Map<number, string>()

  add(call: () => string): string {
    const index = this.calls.push(call) - 1
    return this.prefix + String(index).padStart(INDEX_WIDTH, '0')
  }

  fill(html: string): string {
    const parts = html.split(this.prefix)
    if (parts.length === 1) return html
    let out = parts.shift() ?? ''
    for (const part of parts) {
      const index = Number(part.slice(0, INDEX_WIDTH))
      const call = this.calls[index]
      if (!call) { out += this.prefix + part; continue }
      const value = this.results.get(index) ?? call()
      this.results.set(index, value)
      out += value + part.slice(INDEX_WIDTH)
    }
    return out
  }
}
