// The pieces of a `style` attribute between its semicolons.

const isSpace = (code: number): boolean => code === 32 || code === 9 || code === 10 || code === 12 || code === 13

/**
 * Without the ASCII whitespace around it, the only whitespace of CSS. Scans from both ends, since an anchored pattern
 * is quadratic in a run of spaces inside the value.
 */
export function trimCss(value: string): string {
  let start = 0
  let end = value.length
  while (start < end && isSpace(value.charCodeAt(start))) start++
  while (end > start && isSpace(value.charCodeAt(end - 1))) end--
  return value.slice(start, end)
}

/** A piece as written, without its comments, and cut at them: text and comments in turn, text first. */
export interface StylePiece { text: string, bare: string, runs: string[] }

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

/**
 * C2-M-102, C2-M-122: a semicolon in quotes, parentheses or a comment ends no declaration, and a comment opens only
 * outside quotes and parentheses.
 */
export function stylePieces(style: string): StylePiece[] {
  SPECIAL.lastIndex = 0
  const result: StylePiece[] = []
  let start = 0
  let from = 0
  let bare = ''
  let runs: string[] = []
  let depth = 0
  const endPiece = (at: number): void => {
    const last = style.slice(from, at)
    runs.push(last)
    result.push({ text: style.slice(start, at), bare: bare + last, runs })
  }
  while (SPECIAL.test(style)) {
    const at = SPECIAL.lastIndex - 1
    const char = style[at]
    if (char === '"' || char === "'") SPECIAL.lastIndex = quoteEnd(style, at)
    else if (char === '(') depth++
    else if (char === ')') depth = Math.max(0, depth - 1)
    else if (depth > 0) continue
    else if (char === ';') {
      endPiece(at)
      start = from = at + 1
      bare = ''
      runs = []
    } else {
      const before = style.slice(from, at - 1)
      const end = commentEnd(style, at - 1)
      bare += before
      runs.push(before, style.slice(at - 1, end))
      from = SPECIAL.lastIndex = end
    }
  }
  endPiece(style.length)
  return result
}
