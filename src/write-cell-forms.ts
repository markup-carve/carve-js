// C2-W-067, C2-W-088, C2-W-117: the content of a pipe table cell as its source can read back: a space for a soft break and
// for a line feed in a value, the content of a form that is not written, no blanks at the ends of a line.
import { type Inline, isInlineParent, isQualifiedExtension, type Node, type TextNode } from './ast.ts'
import { treesEqual } from './ast-json.ts'

/** A node of a cell in the form its source can hold, with the nodes of the tree that it stands for. */
export interface CellItem {
  readonly node: Inline
  readonly from: readonly Inline[]
}

/** A loss at a node, or at one of its fields. */
export type NodeLoss = readonly [node: Node, field: string | null]

/** The fields that no source holds at a text or a hard break. Behind a code span they end it. */
const HOSTED: readonly ('attrs' | 'lang' | 'dir')[] = ['attrs', 'lang', 'dir']

const VALUES: ReadonlySet<Node['type']> = new Set(['comment', 'text'])

/** Whether a text is written as nothing but a blank. */
export const isBlank = (value: string): boolean => /^[ \t]*$/u.test(value)

/** A text whose value ends in a blank, or holds a character that no cell gives back. */
const UNEVEN = /^[ \t]|[ \t]$|[\n\0]/u

const isPlain = (node: Inline): node is TextNode =>
  node.type === 'text' && !UNEVEN.test(node.value) && HOSTED.every((field) => node[field] === undefined)

/** Whether the blanks in front of `node` are no content. */
const endsLine = (node: Node): boolean => node.type === 'hard_break' || (node.type === 'comment' && node.form === 'line')

const text = (value: string): TextNode => ({ type: 'text', value })

export function sameCell(a: readonly CellItem[], b: readonly CellItem[]): boolean {
  return a.length === b.length && a.every(({ node }, at) => {
    const other = b[at]?.node
    if (other === undefined) return false
    return isPlain(node) && isPlain(other) ? node.value === other.value : treesEqual(node, other)
  })
}

/** Reads the forms of cells and collects what they leave out. */
export class CellForms {
  readonly losses: NodeLoss[] = []
  /** Whether an extension of the supplied tree is written as its fallback; null for a tree that a source reads as. */
  private readonly isLost: ((node: Node) => boolean) | null

  constructor(isLost: ((node: Node) => boolean) | null) {
    this.isLost = isLost
  }

  /** The form of a cell with the content `nodes`, which its source reads as `back`. */
  cell(nodes: readonly Inline[], back?: readonly CellItem[]): CellItem[] {
    const [only] = nodes
    if (only === undefined) return []
    if (nodes.length === 1 && isPlain(only)) return only.value === '' ? [] : [{ node: only, from: nodes }]
    const items = this.joined(this.items(nodes))
    const read = this.trimmed(items)
    // In a source, a text beside a line comment stands on another line, and so may one with a recorded row.
    if (this.isLost === null || (back !== undefined && sameCell(read, back))) return read
    const taken = this.withTaken(items)
    return taken === items ? read : this.trimmed(taken)
  }

  private trimmed(items: readonly CellItem[]): CellItem[] {
    return items.flatMap((item, at) => {
      if (item.node.type !== 'text') return [item]
      let { value } = item.node
      const last = items[at - 1]?.node
      if (last === undefined || last.type === 'hard_break') value = value.replace(/^[ \t]+/u, '')
      // The row behind a line comment starts with one blank.
      else if (endsLine(last)) value = value.replace(/^[ \t]+/u, ' ')
      const next = items[at + 1]?.node
      if (next === undefined || endsLine(next)) value = value.replace(/[ \t]+$/u, '')
      if (value === '') return []
      return value === item.node.value ? [item] : [{ node: text(value), from: item.from }]
    })
  }

  /** C2-W-059: a line comment takes in the text behind it, and ends without blanks. */
  private withTaken(items: CellItem[]): CellItem[] {
    const at = items.length - (items.at(-1)?.node.type === 'text' ? 2 : 1)
    const item = items[at]
    if (item?.node.type !== 'comment' || item.node.form !== 'line') return items
    const behind = items[at + 1]
    const taken = behind?.node.type === 'text' ? behind.node.value : ''
    const value = (item.node.value + taken).replace(/[ \t]+$/u, '')
    if (value === item.node.value || (behind !== undefined && isBlank(taken))) return items
    for (const node of [...item.from, ...behind?.from ?? []]) {
      if (VALUES.has(node.type)) this.losses.push([node, 'value'])
    }
    return [...items.slice(0, at), { node: { ...item.node, value }, from: item.from }]
  }

  private items(nodes: readonly Inline[]): CellItem[] {
    return nodes.flatMap((node) => {
      const content = this.unwritten(node)
      if (content === null) return [{ node: this.form(node), from: [node] }]
      this.losses.push([node, null])
      return this.items(content)
    })
  }

  /** The content of a node that is written as its content alone. */
  private unwritten(node: Inline): readonly Inline[] | null {
    if (node.type === 'small_caps') return node.children
    if (node.type !== 'inline_extension' || !isQualifiedExtension(node) || this.isLost?.(node) !== true) return null
    return node.fallback ?? node.children
  }

  private form(node: Inline): Inline {
    if (node.type === 'soft_break') {
      this.losses.push([node, null])
      return text(' ')
    }
    if (node.type === 'hard_break') return this.losesFields(node) ? { type: 'hard_break' } : node
    if (node.type === 'text') {
      const value = this.line(node, node.value.replaceAll('\0', '\uFFFD'))
      return this.losesFields(node) || value !== node.value ? text(value) : node
    }
    if (node.type === 'code' || node.type === 'math' || node.type === 'literal_inline' || node.type === 'raw_inline' ||
      node.type === 'comment') {
      const value = this.line(node, node.value)
      return value === node.value ? node : { ...node, value }
    }
    return this.wrapper(node)
  }

  private losesFields(node: Inline): boolean {
    let lost = false
    for (const field of HOSTED) {
      if (node[field] === undefined) continue
      this.losses.push([node, field])
      lost = true
    }
    return lost
  }

  private line(node: Inline, value: string): string {
    if (!value.includes('\n')) return value
    this.losses.push([node, 'value'])
    return value.replaceAll('\n', ' ')
  }

  private wrapper(node: Inline): Inline {
    const keyValues = node.attrs?.keyValues
    const spaced = keyValues?.some(([, value]) => value.includes('\n')) !== true ? node : { ...node, attrs: { ...node.attrs,
      keyValues: keyValues.map(([key, value]): [string, string] => [key, value.replaceAll('\n', ' ')]) } }
    if (node.type === 'inline_extension' || !isInlineParent(spaced)) return spaced
    return { ...spaced, children: this.joined(this.items(spaced.children)).map((item) => item.node) }
  }

  /** C2-A-040: each run of texts as one. C2-W-112: a code span behind another one reads as a part of it. */
  private joined(items: readonly CellItem[]): CellItem[] {
    const out: CellItem[] = []
    for (const item of items) {
      const before = out.at(-1)
      if (item.node.type === 'text' && before?.node.type === 'text') {
        out[out.length - 1] = { node: text(before.node.value + item.node.value), from: [...before.from, ...item.from] }
      } else if (item.node.type === 'code' && before?.node.type === 'code' && HOSTED.every((field) => before.node[field] === undefined)) {
        const [first] = item.from
        if (first !== undefined) this.losses.push([first, null])
        out[out.length - 1] = { node: { ...before.node, value: before.node.value + item.node.value }, from: before.from }
      } else out.push(item)
    }
    return out
  }
}
