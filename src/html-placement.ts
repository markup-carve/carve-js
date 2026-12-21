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
  code?: LaterCode
}

// C2-H-206: calls after a pending note section must wait for its own code
// blocks. The writer may embed a block in nested extension output. Opaque
// slots survive that assembly and are filled once, even in shared fragments.
export class LaterCode {
  private readonly prefix = '\0' + globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-') + ':'
  private readonly calls: (() => string)[] = []
  private readonly results = new Map<number, string>()

  add(call: () => string): string {
    const index = this.calls.push(call) - 1
    return this.prefix + index + '\0'
  }

  fill(html: string): string {
    const parts = html.split(this.prefix)
    if (parts.length === 1) return html
    let out = parts.shift() ?? ''
    for (const part of parts) {
      const end = part.indexOf('\0')
      const index = Number(part.slice(0, end))
      const call = this.calls[index]
      if (end < 1 || !call) { out += this.prefix + part; continue }
      const value = this.results.get(index) ?? call()
      this.results.set(index, value)
      out += value + part.slice(end + 1)
    }
    return out
  }
}
