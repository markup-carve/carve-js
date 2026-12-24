import { rendererOrigin } from './resolve-extension.ts'
import { forEachSlot, type Node } from './ast.ts'
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import type { ByteRange } from './byte-range.ts'
import { markTopLevelRange } from './diagnostics.ts'
import type { Render } from './html-attributes.ts'
import { definitionDestinationEnd, isLinkDefinition, skipSpaceRun } from './lines.ts'
import { unitBytes, utf8Length } from './positions.ts'
import { isAsciiPunctuation } from './unicode.ts'

/** One index per render. References need not visit definitions in source order. */
class SourceRanges {
  readonly offsets: Uint32Array
  readonly definitions = new Map<Node, ByteRange | undefined>()
  /** The range of each dropped attribute by its node, which every copy of a snippet node asks for again. */
  readonly dropped = new Map<Node, Map<string, ByteRange | undefined>>()
  readonly source: string

  constructor(source: string) {
    this.source = source
    this.offsets = new Uint32Array(utf8Length(source) + 1)
    let byte = 0
    for (let at = 0; at < source.length; at++) {
      this.offsets[byte] = at
      byte += unitBytes(source, at)
    }
    this.offsets[byte] = source.length
  }

  text(node: Node): string {
    const pos = node.pos
    if (pos === undefined || pos.file !== undefined) return ''
    return this.source.slice(this.offsets[pos.startOffset], this.offsets[pos.endOffset])
  }
}

const ranges = new WeakMap<Render, SourceRanges>()

function index(r: Render, source: string): SourceRanges {
  let found = ranges.get(r)
  if (found?.source !== source) ranges.set(r, found = new SourceRanges(source))
  return found
}

function span(node: Node, text: string, from: number, to: number): ByteRange {
  const startOffset = (node.pos?.startOffset ?? 0) + utf8Length(text.slice(0, from))
  return { startOffset, endOffset: startOffset + utf8Length(text.slice(from, to)) }
}

function report(r: Render, range: ByteRange): void {
  const entry = r.losses.entries.at(-1)
  if (entry === undefined) return
  entry.range = { ...range }
  markTopLevelRange(entry)
}

function destinationSpan(node: Node, text: string): ByteRange | undefined {
  for (const match of text.matchAll(/^[ \t>]*\[/gmu)) {
    const open = match.index + match[0].length - 1
    const end = text.slice(open).search(/[\r\n]/u)
    const limit = end < 0 ? text.length : open + end
    if (!isLinkDefinition(text, open, limit)) continue
    let close = open + 1
    while (text[close] !== ']') close += text[close] === '\\' ? 2 : 1
    const from = skipSpaceRun(text, close + 2, limit)
    return span(node, text, from, definitionDestinationEnd(text, from, limit))
  }
  return undefined
}

export function definitionRange(r: Render, node: Node): void {
  if (typeof r.source !== 'string') return
  const source = index(r, r.source)
  if (!source.definitions.has(node)) source.definitions.set(node, destinationSpan(node, source.text(node)))
  const range = source.definitions.get(node)
  if (range !== undefined) report(r, range)
}

function rawOffset(text: string, at: number, length: number): number {
  for (let i = 0; i < length; i++, at++) {
    if (text[at] === '\\' && isAsciiPunctuation(text.charCodeAt(at + 1))) at++
  }
  return at
}

function attributeOwner(r: Render, node: Node, name: string): Node {
  if ((node.type !== 'link' && node.type !== 'image') || node.key === undefined) return node
  if (node.attrs?.keyValues?.some(([key]) => key.toLowerCase() === name)) return node
  return r.resolution.definitionOf.get(rendererOrigin(node)) ?? r.resolution.definitions.get(node.key) ?? node
}

/** A key as written, `from` to `to`, with its `=`, in the attribute block at `open`. */
interface WrittenKey { from: number, to: number, equals: number | undefined, open: number }

/** The attribute blocks in the source of a node, and the places in them that give a key a decoded value. */
class WrittenBlocks {
  readonly keys: WrittenKey[] = []
  /** The end of the attribute lines that the text starts with. */
  lead = 0
  /** The start of the attribute blocks that the text ends with. */
  trailing: number

  constructor(text: string, name: string, value: string) {
    const memo = emptyMemo()
    let previous = -1
    let run = text.length
    let leading = true
    for (let open = text.indexOf('{'); open >= 0;) {
      const close = readAttributeBlock(text, open, text.length, memo, null)
      if (close < 0) {
        open = text.indexOf('{', open + 1)
        continue
      }
      readAttributeBlock(text, open, close, emptyMemo(), {
        id() {}, className() {}, lang() {},
        key: (key, decoded, from, equals, to) => {
          if (key.toLowerCase() === name && decoded === value && from !== undefined && to !== undefined) {
            this.keys.push({ from, to, equals, open })
          }
        },
      })
      leading &&= /^[ \t\r\n>]*$/.test(text.slice(this.lead, open))
      if (leading) this.lead = close
      if (open !== previous) run = open
      previous = close
      open = text.indexOf('{', close)
    }
    this.trailing = previous === text.length ? run : text.length
  }
}

/** The nodes that end with literal text. */
const LITERAL: ReadonlySet<Node['type']> = new Set(['code_block', 'raw_block', 'block_extension'])

/**
 * The string offsets of `owner`'s source that its child nodes stand at. The code block in the fallback of a claimed fence is
 * the owner itself, so its children count.
 */
function childSpans(owner: Node, source: SourceRanges): (readonly [number, number])[] {
  const base = source.offsets[owner.pos?.startOffset ?? 0] ?? 0
  const spans: (readonly [number, number])[] = []
  const visit = (children: readonly Node[]): void => {
    for (const child of children) {
      const { pos } = child
      if (pos === undefined || pos.file !== undefined) continue
      if (child.type === 'code_block' && owner.type === 'block_extension' && pos.endOffset === owner.pos?.endOffset) {
        forEachSlot(child, visit)
      } else spans.push([source.offsets[pos.startOffset]! - base, source.offsets[pos.endOffset]! - base])
    }
  }
  forEachSlot(owner, visit)
  return spans.sort((a, b) => a[0] - b[0])
}

/** The place where `owner` itself gives `name` the `value`. An equal attribute in its content is another node's or text. */
function droppedSpan(owner: Node, source: SourceRanges, name: string, value: string): ByteRange | undefined {
  const text = source.text(owner)
  const { keys, lead, trailing } = new WrittenBlocks(text, name, value)
  const spans = childSpans(owner, source)
  let next = 0
  const own = keys.filter(({ from }) => {
    while (next < spans.length && spans[next]![1] <= from) next++
    return next === spans.length || spans[next]![0] > from
  }).reverse()
  const lineEnd = text.indexOf('\n', lead + text.slice(lead).search(/[^ \t\r\n>]|$/))
  const found = own.find(({ open }) => open < lead) ??
    (LITERAL.has(owner.type) ? undefined : own.find(({ open }) => open >= trailing)) ??
    own.find(({ open }) => lineEnd < 0 || open < lineEnd) ?? own[0]
  return found === undefined ? undefined : span(owner, text, found.from, found.to)
}

/**
 * C2-W-138: locate the last entry at the key `name` with the `value` that `node` gives in its attribute lines, behind an
 * inline node or in the opener of a block. False where its source does not hold it as an attribute of its own.
 */
export function droppedAttributeRange(r: Render, node: Node, name: string, value: string): boolean {
  if (typeof r.source !== 'string') return false
  const source = index(r, r.source)
  const owner = attributeOwner(r, node, name)
  const key = `${name}=${value}`
  let found = source.dropped.get(owner)
  if (found === undefined) source.dropped.set(owner, found = new Map<string, ByteRange | undefined>())
  if (!found.has(key)) found.set(key, droppedSpan(owner, source, name, value))
  const range = found.get(key)
  if (range !== undefined) report(r, range)
  return range !== undefined
}

/** C2-H-159: map the decoded token through the winning attribute's source spelling. */
export function deniedAttributeRange(r: Render, node: Node, name: string, value: string, from: number, to: number): void {
  if (typeof r.source !== 'string') return
  const owner = attributeOwner(r, node, name)
  const text = index(r, r.source).text(owner)
  let at = -1
  for (const { equals } of new WrittenBlocks(text, name, value).keys) {
    if (equals === undefined) continue
    const quote = text[equals + 1]
    at = equals + (quote === '"' || quote === "'" ? 2 : 1)
  }
  if (at >= 0) report(r, span(owner, text, rawOffset(text, at, from), rawOffset(text, at, to)))
}
