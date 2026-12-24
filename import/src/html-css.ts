// The pieces of a `style` attribute between its semicolons.

/** A piece as written, and without its comments. */
export interface StylePiece { text: string, bare: string }

/** The offset behind the string that opens at `start`, or the end of an unclosed one. */
function quoteEnd(style: string, start: number): number {
  const quote = style[start]
  for (let at = start + 1; at < style.length; at++) {
    if (style[at] === '\\') at++
    else if (style[at] === quote) return at + 1
  }
  return style.length
}

function commentEnd(style: string, start: number): number {
  const end = style.indexOf('*/', start + 2)
  return end < 0 ? style.length : end + 2
}

const SPECIAL = /["'();]|\/\*/g

function pieces(style: string, comments: boolean): StylePiece[] {
  SPECIAL.lastIndex = 0
  const result: StylePiece[] = []
  let start = 0
  let from = 0
  let bare = ''
  let depth = 0
  while (SPECIAL.test(style)) {
    const at = SPECIAL.lastIndex - 1
    const char = style[at]
    if (char === '"' || char === "'") SPECIAL.lastIndex = quoteEnd(style, at)
    else if (char === '(') depth++
    else if (char === ')') depth = Math.max(0, depth - 1)
    else if (depth > 0) continue
    else if (char === ';') {
      result.push({ text: style.slice(start, at), bare: bare + style.slice(from, at) })
      start = from = at + 1
      bare = ''
    } else if (comments) {
      bare += style.slice(from, at - 1)
      from = SPECIAL.lastIndex = commentEnd(style, at - 1)
    }
  }
  result.push({ text: style.slice(start), bare: bare + style.slice(from) })
  return result
}

/** C2-M-102: a semicolon in quotes or parentheses ends no declaration. */
export function declarationParts(style: string): string[] { return pieces(style, false).map(piece => piece.text) }

/** C2-M-122: a semicolon in a comment outside quotes and parentheses ends no declaration either. */
export function commentedParts(style: string): StylePiece[] { return pieces(style, true) }
