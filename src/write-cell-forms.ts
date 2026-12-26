// C2-W-067, C2-W-088, C2-W-117: the content of a pipe table cell as its source can read back: a space for a soft break and
// for a line feed in a value, the content of a form that is not written, no blanks at the ends of a line.
import { type Attrs, type Inline, isInlineParent, isQualifiedExtension, type Node, type TextNode } from './ast.ts'
import { treesEqual } from './ast-json.ts'
import type { LostNodes } from './write-lost-nodes.ts'
import { NO_HOSTS } from './write-writable.ts'

/** A node of a cell in the form its source can hold, with the nodes of the tree that it stands for. */
export interface CellItem {
  readonly node: Inline
  readonly from: readonly Inline[]
}

/** A loss at a node, or at one of its fields. */
export type NodeLoss = readonly [node: Node, field: string | null]

/** The fields that no source holds at a text, a break or an atom without attributes. Behind a code span they end it. */
const HOSTED: readonly ('attrs' | 'lang' | 'dir')[] = ['attrs', 'lang', 'dir']

/** The nodes that no field of `HOSTED` can stand behind. */
const isUnhosted = (node: Node): boolean => node.type === 'text' || node.type === 'non_breaking_space' || NO_HOSTS.has(node.type)

/** The fields that make up the content of a node, whose losses are none beside it. */
const OWN_CONTENT: ReadonlySet<string> = new Set(['type', 'value', 'children', 'pos'])

const VALUES: ReadonlySet<Node['type']> = new Set(['comment', 'text'])

/** Whether a text is written as nothing but a blank. */
export const isBlank = (value: string): boolean => /^[ \t]*$/u.test(value)

/** A text whose value ends in a blank, or holds a character that no cell gives back. */
const UNEVEN = /^[ \t]|[ \t]$|[\n\0]/u

const isPlain = (node: Inline): node is TextNode =>
  node.type === 'text' && !UNEVEN.test(node.value) && HOSTED.every((field) => node[field] === undefined)

/** Whether the blanks in front of `node` are no content. */
const endsLine = (node: Node): boolean => node.type === 'hard_break' || (node.type === 'comment' && node.form === 'line')

/** C2-W-050: a class with a blank reads back as one class for each of its words. */
const splitsClass = ({ attrs }: Node): boolean => attrs?.classes?.some((name) => /\s/u.test(name)) === true

const onOneLine = (values: [string, string][]): [string, string][] => values.map(([key, value]) => [key, value.replaceAll('\n', ' ')])

/** `attrs` as a source gives them back: a class for each word, a space for a line feed and no value with a NUL. */
export function readAttributes(attrs: Attrs): Attrs {
  const read = { ...attrs }
  const classes = attrs.classes?.flatMap((name) => name.split(/\s+/u).filter((word) => word !== '')) ?? []
  if (classes.length > 0) read.classes = classes
  else delete read.classes
  const keyValues = attrs.keyValues?.filter(([, value]) => !value.includes('\0')) ?? []
  if (keyValues.length > 0) read.keyValues = onOneLine(keyValues)
  else delete read.keyValues
  return read
}

/** Whether `a` and `b` have the same value in `field`, or both none. */
export function sameField(a: Node, b: Node, field: string): boolean {
  return Reflect.get(a, field) === Reflect.get(b, field) || treesEqual(withField(a, field), withField(b, field))
}

function withField(node: Node, field: string): Node {
  const only: Node = { type: 'span', children: [] }
  if (Reflect.get(node, field) !== undefined) Reflect.set(only, field, Reflect.get(node, field))
  return only
}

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
  /** The texts whose form is without a blank at the end of a line, or with another character for a NUL. */
  readonly uneven = new Set<Node>()
  /** Those of `uneven` that lost a blank at the start of a line or a NUL. The writer cuts a blank at an end unreported. */
  readonly cut = new Set<Node>()
  /** The fields that a report names and the source that was compared last gives back. */
  readonly intact = new Map<Node, Set<string>>()
  /** What the write of the supplied tree has reported; null for a tree that a source reads as. */
  private readonly lost: LostNodes | null
  /** The node of the tree that a changed form stands for. */
  private readonly origins = new Map<Node, Node>()
  /** The form that one with values of a source was made from. */
  private readonly unread = new Map<Node, Node>()

  constructor(lost: LostNodes | null) {
    this.lost = lost
  }

  /** The form of a cell with the content `nodes`, which its source reads as `back`. */
  cell(nodes: readonly Inline[], back?: readonly CellItem[]): CellItem[] {
    const [only] = nodes
    if (only === undefined) return []
    if (nodes.length === 1 && isPlain(only)) return only.value === '' ? [] : [{ node: only, from: nodes }]
    const items = this.joined(this.items(nodes))
    const read = this.asRead(this.trimmed(items), back)
    // In a source, a text beside a line comment stands on another line, and so may one with a recorded row.
    if (this.lost === null || (back !== undefined && sameCell(read, back))) return read
    const taken = this.withTaken(items)
    return taken === items ? read : this.asRead(this.trimmed(taken), back)
  }

  /** `items`, which a source reads as `back`, with the values that it gives the fields that a report names. */
  asRead(items: CellItem[], back?: readonly CellItem[]): CellItem[]
  asRead(items: readonly CellItem[], back?: readonly CellItem[]): readonly CellItem[]
  asRead(items: readonly CellItem[], back?: readonly CellItem[]): readonly CellItem[] {
    if (this.lost === null || items.length !== back?.length) return items
    let changed = false
    const read = items.map((item, at) => {
      const node = this.nodeAsRead(item.node, back[at]?.node)
      if (node === item.node) return item
      changed = true
      return { node, from: item.from }
    })
    return changed ? read : items
  }

  /** `node` with the values that `back` has for the fields that a report names. */
  nodeAsRead(node: Inline, back: Inline | undefined): Inline {
    if (node.type !== back?.type) return node
    const read = this.fieldsAsRead(node, back)
    if (!isInlineParent(read) || !isInlineParent(back) || read.children.length !== back.children.length) return read
    const { children: before } = read
    const children = before.map((child, at) => this.nodeAsRead(child, back.children[at]))
    return children.every((child, at) => child === before[at]) ? read : this.changed(read, { children })
  }

  private fieldsAsRead(node: Inline, back: Inline): Inline {
    const origin = this.origins.get(node) ?? node
    const form = this.unread.get(node) ?? node
    let read = node
    for (const field of this.namedFields(node, origin)) {
      const isLeftOut = Reflect.get(back, field) === undefined
      if (!isLeftOut && sameField(back, form, field)) this.noteIntact(origin, field)
      if (sameField(back, node, field)) continue
      if (read === node) {
        read = this.changed(node, {})
        this.unread.set(read, form)
      }
      if (isLeftOut) Reflect.deleteProperty(read, field)
      else Reflect.set(read, field, Reflect.get(back, field))
    }
    return read
  }

  /** The fields beside the content of `node`, the form of `origin`, that a report names or that split a class. */
  private namedFields(node: Inline, origin: Node): string[] {
    const isSplit = splitsClass(node)
    if (!isSplit && this.lost?.has(origin) !== true) return []
    return Object.keys(origin).filter((field) => !OWN_CONTENT.has(field) &&
      ((isSplit && field === 'attrs') || this.lost?.holds(origin, field) === true))
  }

  private noteIntact(node: Node, field: string): void {
    const fields = this.intact.get(node)
    if (fields === undefined) this.intact.set(node, new Set([field]))
    else fields.add(field)
  }

  /** A copy of the form `node` with other `fields`. */
  private changed<T extends Inline>(node: T, fields: Partial<T>): T {
    const copy = { ...node, ...fields }
    this.origins.set(copy, this.origins.get(node) ?? node)
    const form = this.unread.get(node)
    if (form !== undefined) this.unread.set(copy, form)
    return copy
  }

  private trimmed(items: readonly CellItem[]): CellItem[] {
    return items.flatMap((item, at) => {
      if (item.node.type !== 'text') return [item]
      let { value } = item.node
      const last = items[at - 1]?.node
      if (last === undefined || last.type === 'hard_break') value = value.replace(/^[ \t]+/u, '')
      // The row behind a line comment starts with one blank.
      else if (endsLine(last)) value = value.replace(/^[ \t]+/u, ' ')
      this.noteUneven(item.from, item.node.value.length - value.length, this.cut)
      const { length } = value
      const next = items[at + 1]?.node
      if (next === undefined || endsLine(next)) value = value.replace(/[ \t]+$/u, '')
      this.noteUneven([...item.from].reverse(), length - value.length)
      if (value === '') return []
      return value === item.node.value ? [item] : [{ node: text(value), from: item.from }]
    })
  }

  /** Notes the texts of `nodes`, from the first on, that `count` blanks were taken from. */
  private noteUneven(nodes: readonly Inline[], count: number, also?: Set<Node>): void {
    let left = count
    for (const node of nodes) {
      if (left <= 0) return
      const length = node.type === 'text' ? node.value.length : 1
      if (node.type === 'text' && length > 0) {
        this.uneven.add(node)
        also?.add(node)
      }
      left -= length
    }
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
    return [...items.slice(0, at), { node: this.changed(item.node, { value }), from: item.from }]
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
    if (node.type !== 'inline_extension' || !isQualifiedExtension(node) || this.lost?.holds(node, null) !== true) return null
    return node.fallback ?? node.children
  }

  private form(node: Inline): Inline {
    if (node.type === 'soft_break') {
      this.losses.push([node, null])
      return text(' ')
    }
    if (node.type === 'text') {
      if (node.value.includes('\0')) {
        this.uneven.add(node)
        this.cut.add(node)
      }
      const value = this.line(node, node.value.replaceAll('\0', '\uFFFD'))
      return this.hosted(node) !== node || value !== node.value ? text(value) : node
    }
    const hosted = this.hosted(node)
    if (node.type === 'hard_break') return hosted
    if (hosted.type === 'code' || hosted.type === 'math' || hosted.type === 'literal_inline' || hosted.type === 'raw_inline' ||
      hosted.type === 'comment') {
      const value = this.line(node, hosted.value)
      return value === hosted.value ? hosted : this.changed(hosted, { value })
    }
    return this.wrapper(hosted)
  }

  /**
   * `node` without the fields that no source holds at it: a direction, and all of them where it has no attributes. The
   * line feeds of its attributes are spaces.
   */
  private hosted(node: Inline): Inline {
    let hosted = node
    for (const field of HOSTED) {
      if (node[field] === undefined || (field !== 'dir' && !isUnhosted(node))) continue
      this.losses.push([node, field])
      if (hosted === node) hosted = this.changed(node, {})
      Reflect.deleteProperty(hosted, field)
    }
    if (hosted.attrs !== undefined && splitsClass(hosted)) this.losses.push([node, 'attrs'])
    const keyValues = hosted.attrs?.keyValues
    if (keyValues?.some(([, value]) => value.includes('\n')) !== true) return hosted
    return this.changed(hosted, { attrs: { ...hosted.attrs, keyValues: onOneLine(keyValues) } })
  }

  private line(node: Inline, value: string): string {
    if (!value.includes('\n')) return value
    this.losses.push([node, 'value'])
    return value.replaceAll('\n', ' ')
  }

  private wrapper(node: Inline): Inline {
    if (node.type === 'inline_extension' || !isInlineParent(node)) return node
    return this.changed(node, { children: this.joined(this.items(node.children)).map((item) => item.node) })
  }

  /** C2-A-040: each run of texts as one. C2-W-112: a code span behind another one reads as a part of it. */
  private joined(items: readonly CellItem[]): CellItem[] {
    const out: CellItem[] = []
    for (const item of items) {
      if (item.node.type === 'text' && item.node.value === '') continue
      const before = out.at(-1)
      if (item.node.type === 'text' && before?.node.type === 'text') {
        out[out.length - 1] = { node: text(before.node.value + item.node.value), from: [...before.from, ...item.from] }
      } else if (item.node.type === 'code' && before?.node.type === 'code' && HOSTED.every((field) => before.node[field] === undefined)) {
        const [first] = item.from
        if (first !== undefined) this.losses.push([first, null])
        out[out.length - 1] = { node: this.changed(before.node, { value: before.node.value + item.node.value }), from: before.from }
      } else out.push(item)
    }
    return out
  }
}
