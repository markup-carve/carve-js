import type { Event, Token } from 'micromark-util-types'
import { normalizeIdentifier } from 'micromark-util-normalize-identifier'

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
  if (!hasTwoIndentedCodes(events)) return html
  const tokens = renderedCodeTokens(source, events)
  if (blocks.length !== tokens.length) return html
  const close = '</code></pre>'
  const first = blocks[0]
  if (first === undefined) return html
  const output = [html.slice(0, first.index)]
  let current = [first[0].slice(0, -close.length)]
  for (let at = 1; at < blocks.length; at++) {
    const previous = blocks[at - 1]
    const next = blocks[at]
    const previousToken = tokens[at - 1]
    const nextToken = tokens[at]
    if (previous === undefined || next === undefined || previousToken === undefined || nextToken === undefined) return html
    const between = html.slice(previous.index + previous[0].length, next.index)
    const gap = source.slice(previousToken.end.offset, nextToken.start.offset)
    if (sameCodeRun(previousToken, nextToken, between, gap)) {
      const body = next[0].slice(next[0].indexOf('>', next[0].indexOf('<code')) + 1, -close.length)
      const blankLines = Math.max(0, (gap.match(/\r\n|\r|\n/gu)?.length ?? 0) - 1)
      current.push('\n'.repeat(blankLines), body)
    } else {
      output.push(current.join(''), close, between)
      current = [next[0].slice(0, -close.length)]
    }
  }
  const last = blocks.at(-1)
  if (last === undefined) return html
  output.push(current.join(''), close, html.slice(last.index + last[0].length))
  return output.join('')
}

function hasTwoIndentedCodes(events: readonly Event[]): boolean {
  let count = 0
  for (const [kind, token] of events) {
    if (kind === 'enter' && token.type === 'codeIndented' && ++count === 2) return true
  }
  return false
}

function sameCodeRun(previous: Token, next: Token, between: string, gap: string): boolean {
  return previous.type === 'codeIndented' && next.type === 'codeIndented' &&
    /^(?:\r\n|\r|\n)*$/u.test(between) && /^(?:(?:\r\n|\r|\n)[ \t]*)+$/u.test(gap)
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
  private readonly stack: Array<{ key?: string; tokens: Token[] }> = []

  constructor(source: string) { this.source = source }

  accept([kind, token]: Event): void {
    if (kind === 'exit' && token.type === 'gfmFootnoteDefinition') {
      const completed = this.stack.pop()
      if (completed?.key !== undefined && !this.definitions.has(completed.key)) {
        this.definitions.set(completed.key, completed.tokens)
      }
      return
    }
    if (kind !== 'enter') return
    if (token.type === 'gfmFootnoteDefinition') {
      this.stack.push({ tokens: [] })
    } else if (token.type === 'gfmFootnoteDefinitionLabelString') {
      const current = this.stack.at(-1)
      if (current === undefined) return
      current.key = this.key(token)
    } else if (token.type === 'gfmFootnoteCallString') {
      this.calls.add(this.key(token))
    } else if (token.type === 'codeFenced' || token.type === 'codeIndented') {
      const current = this.stack.at(-1)
      if (current === undefined) this.main.push(token)
      else current.tokens.push(token)
    }
  }

  tokens(): Token[] {
    for (const call of this.calls) {
      for (const token of this.definitions.get(call) ?? []) this.main.push(token)
      this.definitions.delete(call)
    }
    for (const key of Object.keys(Object.fromEntries(this.definitions))) {
      for (const token of this.definitions.get(key) ?? []) this.main.push(token)
    }
    return this.main
  }

  private key(token: Token): string {
    return normalizeIdentifier(this.source.slice(token.start.offset, token.end.offset))
  }
}
