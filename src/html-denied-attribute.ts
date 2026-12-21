import { rendererOrigin } from './resolve-extension.ts'
import type { Node } from './ast.ts'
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

/** C2-H-159: map the decoded token through the winning attribute's source spelling. */
export function deniedAttributeRange(r: Render, node: Node, name: string, value: string, from: number, to: number): void {
  if (typeof r.source !== 'string') return
  const owner = attributeOwner(r, node, name)
  const text = index(r, r.source).text(owner)
  const memo = emptyMemo()
  let at = -1
  for (let open = text.indexOf('{'); open >= 0;) {
    const end = readAttributeBlock(text, open, text.length, memo, null)
    if (end < 0) {
      open = text.indexOf('{', open + 1)
      continue
    }
    readAttributeBlock(text, open, end, emptyMemo(), {
      id() {}, className() {}, lang() {},
      key(key, decoded, _start, equals) {
        if (key.toLowerCase() !== name || decoded !== value || equals === undefined) return
        const quote = text[equals + 1]
        at = equals + (quote === '"' || quote === "'" ? 2 : 1)
      },
    })
    open = text.indexOf('{', end)
  }
  if (at >= 0) report(r, span(owner, text, rawOffset(text, at, from), rawOffset(text, at, to)))
}
