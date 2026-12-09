// renderDiff: moving fragment HTML to the depth render writes it at.
/** Elements whose content lines are all block lines. */
const BLOCK_PARENTS = new Set(['blockquote', 'colgroup', 'details', 'div', 'dl', 'figure', 'aside', 'nav', 'ol', 'section',
  'table', 'tbody', 'tfoot', 'thead', 'tr', 'ul'])
/** Elements that hold inline text or blocks: render writes their block lines indented, their text lines at column 0. */
const MIXED_PARENTS = new Set(['caption', 'dd', 'dt', 'figcaption', 'li', 'td', 'th'])
const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source',
  'track', 'wbr'])
const TAG = /<(\/?)([A-Za-z][\w-]*)\b[^>]*?(\/?)>/g

/** Whether `line`, opened inside `parent`, is a line of block layout and not inline text or the content of a `<pre>`. */
function isBlockLine(line: string, parent: string | undefined): boolean {
  if (parent === undefined || BLOCK_PARENTS.has(parent)) return /^\s*</.test(line)
  if (!MIXED_PARENTS.has(parent)) return false
  return /^\s+</.test(line) || line.startsWith(`</${parent}>`)
}

/** Follows the open elements through `line`; the generated `<ins>` and `<del>` markers belong to their parent. */
function trackElements(line: string, open: string[]): void {
  for (const [, closing, tag, selfClosing] of line.matchAll(TAG)) {
    const name = (tag ?? '').toLowerCase()
    if (name === 'ins' || name === 'del' || VOID_ELEMENTS.has(name) || selfClosing === '/') continue
    if (closing === '') { open.push(name); continue }
    const at = open.lastIndexOf(name)
    if (at >= 0) open.length = at
  }
}

/**
 * Moves the block lines of `html` by `level` steps of two spaces (a negative level removes them). Inline text lines,
 * the content of a `<pre>` included, never move: render writes them at column 0.
 */
export function indentHtml(html: string, level: number): string {
  if (level === 0) return html
  const open: string[] = []
  return html.split('\n').map((line) => {
    const block = isBlockLine(line, open.at(-1))
    trackElements(line, open)
    if (!block) return line
    return level > 0 ? '  '.repeat(level) + line : line.slice(Math.min(-2 * level, line.length - line.trimStart().length))
  }).join('\n')
}
