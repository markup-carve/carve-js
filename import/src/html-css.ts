// The pieces of a `style` attribute between its semicolons.

class CssSeparator {
  private depth = 0
  private quote: string | undefined
  private escaped = false

  /** Whether the next character stands outside quotes and parentheses. */
  get isOutside(): boolean { return this.quote === undefined && this.depth === 0 }

  endsAt(char: string): boolean {
    if (this.quote !== undefined) return this.insideQuote(char)
    if (char === '"' || char === "'") { this.quote = char; return false }
    if (char === '(') { this.depth++; return false }
    if (char === ')') { this.depth = Math.max(0, this.depth - 1); return false }
    return char === ';' && this.depth === 0
  }

  private insideQuote(char: string): boolean {
    if (this.escaped) { this.escaped = false; return false }
    if (char === '\\') { this.escaped = true; return false }
    if (char === this.quote) this.quote = undefined
    return false
  }
}

/** A piece as written, and without its comments. */
export interface StylePiece { text: string, bare: string }

function pieces(style: string, comments: boolean): StylePiece[] {
  const separator = new CssSeparator()
  const result: StylePiece[] = []
  let start = 0
  let from = 0
  let bare = ''
  for (let at = 0; at < style.length; at++) {
    if (comments && separator.isOutside && style.startsWith('/*', at)) {
      const end = style.indexOf('*/', at + 2)
      bare += style.slice(from, at)
      from = end < 0 ? style.length : end + 2
      at = from - 1
    } else if (separator.endsAt(style[at] ?? '')) {
      result.push({ text: style.slice(start, at), bare: bare + style.slice(from, at) })
      start = from = at + 1
      bare = ''
    }
  }
  result.push({ text: style.slice(start), bare: bare + style.slice(from) })
  return result
}

/** C2-M-102: a semicolon in quotes or parentheses ends no declaration. */
export function declarationParts(style: string): string[] { return pieces(style, false).map(piece => piece.text) }

/** C2-M-122: a semicolon in a comment outside quotes and parentheses ends no declaration either. */
export function commentedParts(style: string): StylePiece[] { return pieces(style, true) }
