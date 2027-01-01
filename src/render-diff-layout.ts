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
  // Only spaces indent a block: a text line can lead with another blank.
  if (parent === undefined || BLOCK_PARENTS.has(parent)) return /^ *</.test(line)
  if (!MIXED_PARENTS.has(parent)) return false
  return /^ +</.test(line) || line.startsWith(`</${parent}>`)
}

/** Raw HTML of a block, which stands at column 0 in a container too. */
const RAW_BLOCK = /^<\/?(?:aside|blockquote|details|dl|div|figure|footer|form|h[1-6]|header|hr|main|nav|ol|p|pre|section|table|ul)\b/i

const LOW_HEADING = / role="heading" aria-level="(?:[7-9]|[1-9]\d+)"/
const DIV_TAG = /<(\/?)div\b[^>]*>/gi

/** For each line that a `div` tag ends, the line that holds its balanced closing tag. */
function closingLines(lines: readonly string[]): Map<number, number> {
  const open: number[] = []
  const closing = new Map<number, number>()
  for (const [at, line] of lines.entries()) {
    for (const { 0: source, 1: slash, index } of line.matchAll(DIV_TAG)) {
      if (slash === '') open.push(index + source.length === line.length ? at : -1)
      else closing.set(open.pop() ?? -1, at)
    }
  }
  return closing
}

/** The elements open at a line; the generated `<ins>` and `<del>` markers belong to their parent. */
class OpenElements {
  private readonly lines: readonly string[]
  private readonly names: string[] = []
  /** Where the `div` of a heading below level six stands (C2-H-021), which holds inline text, or -1. */
  private heading = -1
  private closing: Map<number, number> | undefined
  /** For each line, the first one behind it that starts with a space. */
  private nextIndented: Int32Array | undefined

  /** Whether each closing tag so far closed an element of these lines. */
  private matched = true

  constructor(lines: readonly string[]) {
    this.lines = lines
  }

  /** Whether the lines so far close what they open and nothing else. */
  isBalanced(): boolean {
    return this.matched && this.names.length === 0
  }

  isBlockLine(line: string): boolean {
    const top = this.names.length - 1
    return (top < 0 || top !== this.heading) && isBlockLine(line, this.names[top])
  }

  follow(line: string, at: number): void {
    for (const { 0: source, 1: closing, 2: tag, 3: selfClosing, index } of line.matchAll(TAG)) {
      const name = (tag ?? '').toLowerCase()
      if (name === 'ins' || name === 'del' || VOID_ELEMENTS.has(name) || selfClosing === '/') continue
      const endsLine = index + source.length === line.length
      if (closing !== '') this.close(name, endsLine && this.endsBlock(at))
      else {
        if (this.heading < 0 && name === 'div' && this.opensHeading(source, at, endsLine)) this.heading = this.names.length
        this.names.push(name)
      }
    }
  }

  /** An authored `role` gives a block container the same name, but its content starts on the next line. */
  private opensHeading(source: string, at: number, endsLine: boolean): boolean {
    if (!source.includes(' role="heading"')) return false
    return !endsLine || (LOW_HEADING.test(source) && this.holdsText(at))
  }

  /**
   * Whether the `div` that ends line `at` is a heading whose first line writes nothing. The blocks of a container are
   * indented, except raw HTML, and its closing tag stands alone at the indent of the opening one, as that of a heading
   * at column 0 whose last line writes nothing does.
   */
  private holdsText(at: number): boolean {
    if ((this.lines[at + 1] ?? ' ').startsWith(' ')) return false
    this.closing ??= closingLines(this.lines)
    const end = this.closing.get(at)
    const indent = /^ */.exec(this.lines[at] ?? '')![0]
    return end === undefined || end === at + 1 || this.lines[end] !== `${indent}</div>` ||
      (indent === '' && this.holdsWriting(at, end) && !this.holdsIndented(at, end))
  }

  /** Whether the first line that is written between `at` and `end` is text and not a raw block of a container. */
  private holdsWriting(at: number, end: number): boolean {
    let line = at + 1
    while (line < end && this.lines[line] === '') line++
    return line < end && !RAW_BLOCK.test(this.lines[line]!)
  }

  /** Whether a line between `at` and `end` starts with a space, which no text line does. */
  private holdsIndented(at: number, end: number): boolean {
    if (this.nextIndented === undefined) {
      this.nextIndented = new Int32Array(this.lines.length)
      let next = this.lines.length
      for (let line = this.lines.length - 1; line >= 0; line--) {
        this.nextIndented[line] = next
        if (this.lines[line]?.startsWith(' ')) next = line
      }
    }
    return (this.nextIndented[at] ?? end) < end
  }

  /** Whether block layout can follow line `at`: text of a heading behind a raw `div` starts at column 0. */
  private endsBlock(at: number): boolean {
    return /^(?: |<\/)/.test(this.lines[at + 1] ?? ' ')
  }

  private close(name: string, endsBlock: boolean): void {
    // The heading ends its line, and raw HTML in it can leave a div of its own open.
    const at = this.heading >= 0 && name === 'div' && endsBlock ? this.heading : this.names.lastIndexOf(name)
    if (at < 0) this.matched = false
    if (at < 0 || (at === this.heading && !endsBlock)) return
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
  const lines = html.split('\n')
  const open = new OpenElements(lines)
  return lines.map((line, at) => {
    const block = open.isBlockLine(line)
    open.follow(line, at)
    if (!block) return line
    return level > 0 ? '  '.repeat(level) + line : line.slice(Math.min(-2 * level, /^ */.exec(line)![0].length))
  }).join('\n')
}

const DEFERRED = /^( *)<carve-deferred-(\d+)\/>$/

interface Body { lines: readonly string[], blocks?: readonly boolean[] }

/**
 * The bodies of nested blocks. Each is indented once at the end and not again for every block around it: a line of its
 * own stands for it, which the blocks around it move as they would move its lines.
 */
export class NestedBodies {
  private readonly bodies: Body[] = []

  /** `indentHtml(html, level)`, with one line for `html` where its lines move alike in every balanced block around it. */
  indent(html: string, level: number): string {
    const lines = html.split('\n')
    if (lines.length < 2 || html.includes(' role="heading"')) return indentHtml(html, level)
    const open = new OpenElements(lines)
    const blocks = lines.map((line, at) => {
      const block = open.isBlockLine(line)
      open.follow(line, at)
      return block
    })
    if (!open.isBalanced()) return indentHtml(html, level)
    this.bodies.push({ lines, blocks })
    return `${'  '.repeat(level)}<carve-deferred-${this.bodies.length - 1}/>`
  }

  /** `html` with each body in the place of its line. */
  fill(html: string): string {
    if (this.bodies.length === 0) return html
    const output: string[] = []
    const open: (Body & { indent: string, at: number })[] = [{ lines: html.split('\n'), indent: '', at: 0 }]
    for (let frame = open[0]; frame !== undefined; frame = open[open.length - 1]) {
      const at = frame.at++
      const line = frame.lines[at]
      if (line === undefined) {
        open.pop()
        continue
      }
      const found = DEFERRED.exec(line)
      const indent = frame.blocks?.[at] === true ? frame.indent : ''
      const body = this.bodies[Number(found?.[2])]
      if (body === undefined) output.push(indent + line)
      else open.push({ ...body, indent: indent + (found?.[1] ?? ''), at: 0 })
    }
    return output.join('\n')
  }
}

export function indentBody(bodies: NestedBodies | undefined, html: string, level: number): string {
  return bodies === undefined ? indentHtml(html, level) : bodies.indent(html, level)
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

export function replaceQuoteBody(html: string, body: string, level: number, bodies: NestedBodies | undefined): string {
  const start = html.indexOf('<blockquote')
  const open = start < 0 ? -1 : html.indexOf('>', start) + 1
  const close = html.lastIndexOf('</blockquote>')
  if (open < 1 || close < open) return html
  return html.slice(0, open) + (body === '' ? '\n' : `\n${indentBody(bodies, body, level + 1)}\n${'  '.repeat(level)}`)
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
  const pending = [node]
  for (let parent = pending.pop(); parent !== undefined; parent = pending.pop()) {
    if (!('children' in parent)) continue
    for (const child of parent.children) {
      if (child.type === type) return true
      pending.push(child)
    }
  }
  return false
}
