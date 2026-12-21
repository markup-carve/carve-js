import type { Node, TextNode } from './ast.ts'
import { maskQuotedBrackets } from './write-quoted-brace.ts'
import { BRACKET_OPEN_CODE, isBracketCode } from './write-tables.ts'

export type Closer = [TextNode, number, [TextNode, number] | null]

/** C2-I-033: a quoted value can span adjacent text leaves after a wrapper is lost. */
export class BracketRun {
  private readonly bare: (node: TextNode, at: number) => boolean
  private readonly open: [TextNode, number][]
  private readonly closers: Closer[] = []
  private readonly parts: TextNode[] = []

  constructor(bare: (node: TextNode, at: number) => boolean, open: [TextNode, number][]) {
    this.bare = bare
    this.open = open
  }

  add(node: TextNode): void {
    this.parts.push(node)
  }

  finish(): Closer[] {
    if (this.parts.length === 0) return this.closers
    const value = maskQuotedBrackets(this.parts.map(node => this.fragment(node)).join(''))
    let offset = 0
    for (const node of this.parts) {
      for (let at = 0; at < node.value.length; at++) {
        const ch = value.charCodeAt(offset + at)
        if (!isBracketCode(ch) || !this.bare(node, at)) continue
        if (ch === BRACKET_OPEN_CODE) this.open.push([node, at])
        else this.closers.push([node, at, this.open.pop() ?? null])
      }
      offset += node.value.length
    }
    this.parts.length = 0
    return this.closers
  }

  // A literal backslash before a brace doubles on output. Only a planned escape shields the brace.
  private fragment(node: TextNode): string {
    if (!node.value.includes('{')) return node.value
    return node.value.replaceAll('{', (brace: string, at: number) => this.bare(node, at) ? brace : ' ')
  }
}

/** Preserve text offsets when an intact attribute crosses a text boundary. */
export function noteFragments(nodes: readonly Node[], escapes?: ReadonlyMap<TextNode, readonly number[]>): Map<TextNode, string> {
  const values = new Map<TextNode, string>()
  let run: TextNode[] = []
  function flush(): void {
    if (run.length === 0) return
    const masked = maskQuotedBrackets(run.map(node => noteFragment(node, escapes?.get(node))).join(''))
    let at = 0
    for (const node of run) {
      values.set(node, masked.slice(at, at + node.value.length))
      at += node.value.length
    }
    run = []
  }
  for (const node of nodes) {
    if (node.type === 'text') run.push(node)
    else flush()
  }
  flush()
  return values
}

function noteFragment(node: TextNode, offsets?: readonly number[]): string {
  if (!offsets?.length) return node.value
  const value = node.value.split('')
  for (const at of offsets) if (value[at] === '^' || value[at] === '[' || value[at] === '{') value[at] = ' '
  return value.join('')
}
