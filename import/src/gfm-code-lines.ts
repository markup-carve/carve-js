import type { Event, Token } from 'micromark-util-types'

/** The 1-based lines of the code blocks in parsed events. */
export function codeBlockLines(events: readonly Event[]): Set<number> {
  const lines = new Set<number>()
  for (const [kind, token] of events) {
    if (kind !== 'exit' || token.type !== 'codeFenced' && token.type !== 'codeIndented') continue
    // An unclosed fence ends at the start of the line behind it.
    const last = token.end.column === 1 ? token.end.line - 1 : token.end.line
    for (let line = token.start.line; line <= last; line++) lines.add(line)
  }
  return lines
}

/** Join micromark's adjacent indented-code tokens after a quote closes into one CommonMark code block. */
export function joinedIndentedCode(source: string, events: readonly Event[], html: string): string {
  const blocks = [...html.matchAll(/<pre><code(?:\s[^>]*)?>[\s\S]*?<\/code><\/pre>/gu)]
  if (blocks.length < 2) return html
  let indented = 0
  for (const [kind, token] of events) if (kind === 'enter' && token.type === 'codeIndented') indented++
  if (indented < 2) return html
  const tokens = renderedCodeTokens(source, events)
  if (blocks.length !== tokens.length) return html
  const close = '</code></pre>'
  const output = [html.slice(0, blocks[0]!.index)]
  let current = [blocks[0]![0].slice(0, -close.length)]
  for (let at = 1; at < blocks.length; at++) {
    const previous = blocks[at - 1]!
    const next = blocks[at]!
    const between = html.slice(previous.index + previous[0].length, next.index)
    const gap = source.slice(tokens[at - 1]!.end.offset, tokens[at]!.start.offset)
    if (tokens[at - 1]!.type === 'codeIndented' && tokens[at]!.type === 'codeIndented' &&
      /^(?:\r\n|\r|\n)*$/u.test(between) && /^(?:(?:\r\n|\r|\n)[ \t]*)+$/u.test(gap)) {
      const body = next[0].slice(next[0].indexOf('>', next[0].indexOf('<code')) + 1, -close.length)
      const blankLines = Math.max(0, (gap.match(/\r\n|\r|\n/gu)?.length ?? 0) - 1)
      current.push('\n'.repeat(blankLines), body)
    } else {
      output.push(current.join(''), close, between)
      current = [next[0].slice(0, -close.length)]
    }
  }
  const last = blocks.at(-1)!
  output.push(current.join(''), close, html.slice(last.index + last[0].length))
  return output.join('')
}

/** GFM renders footnote definitions after the main body, in first-reference order. */
function renderedCodeTokens(source: string, events: readonly Event[]): Token[] {
  const order = new CodeTokenOrder(source)
  for (const event of events) order.accept(event)
  return order.tokens()
}

class CodeTokenOrder {
  private readonly source: string
  private readonly main: Token[] = []
  private readonly definitions = new Map<string, Token[]>()
  private readonly calls = new Set<string>()
  private definition: string | undefined

  constructor(source: string) { this.source = source }

  accept([kind, token]: Event): void {
    if (kind === 'exit' && token.type === 'gfmFootnoteDefinition') { this.definition = undefined; return }
    if (kind !== 'enter') return
    if (token.type === 'gfmFootnoteDefinition') {
      this.definition = this.key(token, /^\[\^([^\]]+)\]:/u)
      if (this.definition !== undefined && !this.definitions.has(this.definition)) this.definitions.set(this.definition, [])
    } else if (token.type === 'gfmFootnoteCall') {
      const call = this.key(token, /^\[\^([^\]]+)\]/u)
      if (call !== undefined) this.calls.add(call)
    } else if (token.type === 'codeFenced' || token.type === 'codeIndented') {
      if (this.definition === undefined) this.main.push(token)
      else this.definitions.get(this.definition)?.push(token)
    }
  }

  tokens(): Token[] {
    for (const call of this.calls) {
      for (const token of this.definitions.get(call) ?? []) this.main.push(token)
      this.definitions.delete(call)
    }
    for (const group of this.definitions.values()) for (const token of group) this.main.push(token)
    return this.main
  }

  private key(token: Token, pattern: RegExp): string | undefined {
    return pattern.exec(this.source.slice(token.start.offset, token.end.offset))?.[1]?.toLowerCase()
  }
}
