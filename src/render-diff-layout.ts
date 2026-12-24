// renderDiff: moving fragment HTML to the depth render writes it at, and filling an element's text slot.
import type { Node } from './ast.ts'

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

const LOW_HEADING = / role="heading" aria-level="(?:[7-9]|[1-9]\d+)"/

/**
 * Whether the `div` that `source` opens at the end of line `at` is a heading below level six whose first line writes
 * nothing. A container with the same attributes puts indented blocks on the next line, or a blank line when it is empty.
 */
function opensBareHeading(source: string, lines: readonly string[], at: number): boolean {
  if (!LOW_HEADING.test(source)) return false
  let next = at + 1
  while (lines[next] === '') next++
  const line = lines[next]
  return line !== undefined && !/^\s/.test(line) && (next === at + 1 || !line.startsWith('</div>'))
}

/** The elements open at a line; the generated `<ins>` and `<del>` markers belong to their parent. */
class OpenElements {
  private readonly names: string[] = []
  /** Where the `div` of a heading below level six stands (C2-H-021), which holds inline text, or -1. */
  private heading = -1

  isBlockLine(line: string): boolean {
    const top = this.names.length - 1
    return (top < 0 || top !== this.heading) && isBlockLine(line, this.names[top])
  }

  /** Reads `line`, which stands at `at` in `lines`. */
  follow(line: string, lines: readonly string[], at: number): void {
    for (const { 0: source, 1: closing, 2: tag, 3: selfClosing, index } of line.matchAll(TAG)) {
      const name = (tag ?? '').toLowerCase()
      if (name === 'ins' || name === 'del' || VOID_ELEMENTS.has(name) || selfClosing === '/') continue
      const endsLine = index + source.length === line.length
      if (closing === '') this.open(name, source, !endsLine || opensBareHeading(source, lines, at))
      else this.close(name, endsLine)
    }
  }

  private open(name: string, source: string, holdsText: boolean): void {
    // An authored `role` gives a block container the same name, but its content starts on the next line.
    if (this.heading < 0 && name === 'div' && holdsText && source.includes(' role="heading"')) this.heading = this.names.length
    this.names.push(name)
  }

  private close(name: string, endsLine: boolean): void {
    // The heading ends its line, and raw HTML in it can leave a div of its own open.
    const at = this.heading >= 0 && name === 'div' && endsLine ? this.heading : this.names.lastIndexOf(name)
    if (at < 0 || (at === this.heading && !endsLine)) return
    this.names.length = at
    if (at <= this.heading) this.heading = -1
  }
}

/**
 * Moves the block lines of `html` by `level` steps of two spaces (a negative level removes them). Inline text lines,
 * the content of a `<pre>` included, never move: render writes them at column 0.
 */
export function indentHtml(html: string, level: number): string {
  if (level === 0) return html
  const open = new OpenElements()
  return html.split('\n').map((line, at, lines) => {
    const block = open.isBlockLine(line)
    open.follow(line, lines, at)
    if (!block) return line
    return level > 0 ? '  '.repeat(level) + line : line.slice(Math.min(-2 * level, /^ */.exec(line)![0].length))
  }).join('\n')
}

export function inside(html: string): string {
  const start = html.indexOf('>') + 1
  const end = html.lastIndexOf('</')
  return start > 0 && end >= start ? html.slice(start, end) : html
}

export function withInside(html: string, value: string): string {
  const start = html.indexOf('>') + 1
  const end = html.lastIndexOf('</')
  return start > 0 && end >= start ? html.slice(0, start) + value + html.slice(end) : html
}

export function replaceTextElement(html: string, value: string): string {
  // C2-H-208: a heading shifted below level six is a div.
  const match = /<(p|h[1-6]|li|dt|dd|div(?=[^>]*\srole="heading"))\b[^>]*>/.exec(html)
  if (match === null) return withInside(html, value)
  const start = match.index + match[0].length
  const close = `</${match[1]}>`
  // Raw HTML in the heading can hold a div of its own.
  const end = match[1] === 'div' ? html.lastIndexOf(close) : html.indexOf(close, start)
  return end < 0 ? html : html.slice(0, start) + value + html.slice(end)
}

/** The level of the quote below its figure, if a caption gives it one. */
export function quoteLevel(html: string): number {
  const prefix = html.slice(0, Math.max(0, html.indexOf('<blockquote')))
  return Math.floor((/(?:^|\n)( *)$/.exec(prefix)?.[1]?.length ?? 0) / 2)
}

export function replaceQuoteBody(html: string, body: string, level: number): string {
  const start = html.indexOf('<blockquote')
  const open = start < 0 ? -1 : html.indexOf('>', start) + 1
  const close = html.lastIndexOf('</blockquote>')
  if (open < 1 || close < open) return html
  return html.slice(0, open) + (body === '' ? '\n' : `\n${indentHtml(body, level + 1)}\n${'  '.repeat(level)}`)
    + html.slice(close)
}

/** The checkbox `render` writes first in a task item; raw HTML in an ordinary item is content (carve-js#6461). */
export function taskCheckbox(html: string, at: number, task: boolean): string | undefined {
  return task ? /^<input\b[^>]*>/.exec(html.slice(at))?.[0] : undefined
}

export function replaceItemText(html: string, value: string, task: boolean): string {
  const head = (task ? /^<li\b[^>]*>(?:<input\b[^>]*>)?\s*(<p\b[^>]*>)?/ : /^<li\b[^>]*>\s*(<p\b[^>]*>)?/).exec(html)
  if (head === null) return replaceTextElement(html, value)
  const paragraphEnd = head[1] === undefined ? -1 : html.indexOf('</p>', head[0].length)
  const end = paragraphEnd < 0 ? html.lastIndexOf('</li>') : paragraphEnd
  return end < head[0].length ? html : html.slice(0, head[0].length) + value + html.slice(end)
}

export function headingSection(html: string): { open: string, heading: string } | null {
  const first = html.indexOf('\n')
  const last = html.lastIndexOf('\n')
  if (first < 0 || last <= first || !html.endsWith('</section>')) return null
  const heading = indentHtml(html.slice(first + 1, last), -1)
  return { open: html.slice(0, first), heading }
}

export function closeSections(levels: number[], output: string[], through: number): void {
  while (levels.length > 0 && levels[levels.length - 1]! >= through) {
    levels.pop()
    output.push(`${'  '.repeat(levels.length)}</section>`)
  }
}

/** Whether a changed block of this type is marked inside, not as a whole. */
export function recursiveBlock(type: Node['type']): boolean {
  return type === 'paragraph' || type === 'heading' || type === 'block_quote' || type === 'list' ||
    type === 'table' || type === 'definition_list'
}

export function containsNestedType(node: Node, type: Node['type']): boolean {
  return 'children' in node && node.children.some((child) => child.type === type || containsNestedType(child, type))
}
