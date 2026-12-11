function isLineSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 10
}

// Only ASCII spaces, tabs and line feeds are trimmed: a no-break space or other Unicode space is content (carve#6438).
export function trimEndLine(text: string): string {
  let end = text.length
  while (end > 0 && isLineSpace(text.charCodeAt(end - 1))) end--
  return text.slice(0, end)
}

export function trimLine(text: string): string {
  let start = 0
  while (start < text.length && isLineSpace(text.charCodeAt(start))) start++
  return trimEndLine(text.slice(start))
}
