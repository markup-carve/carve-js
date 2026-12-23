// The two engines the tool stands between. The 0.1 engine is the build of `upgrade/engine-0.1/`
// (`build/engine-0.1/`); the 0.2 engine is `src/`. Nothing here is imported by either.
import { carveToHtml, LIB_VERSION, parse } from '../../build/engine-0.1/index.js'
import { forEachSlot, type Node } from '../../src/ast.ts'
import { unitBytes } from '../../src/positions.ts'
import { parse as parse02, render } from '../../src/index.ts'

export interface Pos {
  startLine: number
  endLine: number
  startColumn: number
  endColumn: number
  startOffset: number
  endOffset: number
}

/** A node of the 0.1 tree, read structurally: the tool only looks at the fields it names. */
export interface Node01 {
  type: string
  footnoteDefPos?: Record<string, Pos>
  footnoteDefs?: Record<string, Node01[]>
  pos?: Pos
  children?: Node01[]
  content?: string | Node01[]
  items?: Node01[]
  target?: Node01 | string
  attrs?: Record<string, unknown>
  [field: string]: unknown
}

export const ENGINE_01_VERSION: string = LIB_VERSION

interface UpgradeSession {
  trees: Map<string, Node01>
  oldHtml: Map<string, string>
  newHtml: [Map<string, string>, Map<string, string>]
}

let activeSession: UpgradeSession | null = null

/**
 * The upgrade is synchronous; repeated passes share the original 0.1 read for one call only. A nested
 * call joins the session already open, so one upgrade reads each text once (carve-js#5520).
 */
export function withUpgradeSession<T>(run: () => T): T {
  if (activeSession !== null) return run()
  activeSession = { trees: new Map<string, Node01>(), oldHtml: new Map<string, string>(),
    newHtml: [new Map<string, string>(), new Map<string, string>()] }
  try { return run() } finally { activeSession = null }
}

/** A code point that takes two UTF-16 units, or a lone surrogate. */
const SURROGATE = /[\u{10000}-\u{10FFFF}\uD800-\uDFFF]/u

/** UTF-16 offset of every code point offset of `src`, one entry past the end. */
function codePointTable(src: string): Uint32Array {
  const table = new Uint32Array(src.length + 1)
  let point = 0
  for (let at = 0; at < src.length; point++) {
    table[point] = at
    const unit = src.charCodeAt(at)
    const low = src.charCodeAt(at + 1)
    at += unit >= 0xd800 && unit <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? 2 : 1
  }
  table[point] = src.length
  return table.subarray(0, point + 1)
}

/**
 * Rewrites the code point offsets of every `pos` in a 0.1 tree of `src` into UTF-16 offsets, in place, so that the
 * tool can slice `src` with them. Lines are kept; columns are not read by the tool and stay as 0.1 counts them.
 */
export function utf16Positions<T extends Node01>(src: string, tree: T): T {
  if (!SURROGATE.test(src)) return tree
  const table = codePointTable(src)
  const at = (offset: number): number => table[Math.min(offset, table.length - 1)]!
  const seen = new WeakSet<object>()
  const convert = (pos: Partial<Pos>): void => {
    if (typeof pos.startOffset === 'number') pos.startOffset = at(pos.startOffset)
    if (typeof pos.endOffset === 'number') pos.endOffset = at(pos.endOffset)
  }
  // Definition positions are direct dictionary values, not nested under a pos field.
  for (const note of Object.values(tree.footnoteDefPos ?? {})) {
    seen.add(note)
    convert(note)
  }
  const stack: unknown[] = [tree]
  while (stack.length > 0) {
    const value = stack.pop()
    if (typeof value !== 'object' || value === null || seen.has(value)) continue
    seen.add(value)
    const pos = Array.isArray(value) ? undefined : (value as { pos?: Partial<Pos> | null }).pos
    if (typeof pos === 'object' && pos !== null && !seen.has(pos)) {
      seen.add(pos)
      convert(pos)
    }
    for (const inner of Object.values(value)) stack.push(inner)
  }
  return tree
}

/** The 0.1 tree of `src` with positions. Offsets are UTF-16 offsets into `src`; lines count from 1. */
export function parse01(src: string): Node01 {
  const cached = activeSession?.trees.get(src)
  if (cached !== undefined) return cached
  const tree = utf16Positions(src, parse(src, { positions: true }) as unknown as Node01)
  activeSession?.trees.set(src, tree)
  return tree
}

/** The HTML the 0.1 engine gives for `src` under its default options. */
export function html01(src: string): string {
  const cached = activeSession?.oldHtml.get(src)
  if (cached !== undefined) return cached
  const html = carveToHtml(src)
  activeSession?.oldHtml.set(src, html)
  return html
}

/** The HTML the 0.2 engine gives for `src`, with the source line of every block for the report. */
export function html02(src: string, rawHtml: boolean): string {
  const cache = activeSession?.newHtml[rawHtml ? 1 : 0]
  const cached = cache?.get(src)
  if (cached !== undefined) return cached
  const html = render(src, { sourceLines: true, rawHtml })
  cache?.set(src, html)
  return html
}

/** The HTML the 0.2 engine gives for the fragment `src`, for a rule that asks how 0.2 reads a line. */
export function probe02(src: string): string {
  return render(src)
}

/** The first line, letter style and delimiter of every ordered list the 0.2 engine reads in `src`. */
export function orderedLists02(src: string): { line: number; style: string; delimiter: string }[] {
  const out: { line: number; style: string; delimiter: string }[] = []
  const stack: unknown[] = [parse02(src, { positions: true })]
  while (stack.length > 0) {
    const node = stack.pop() as { type?: string; marker?: { kind?: string; style?: string; delimiter?: string };
      pos?: { startLine: number }; children?: unknown[] }
    if (node.type === 'list' && node.marker?.kind === 'ordered' && node.pos !== undefined) {
      out.push({ line: node.pos.startLine, style: node.marker.style ?? '', delimiter: node.marker.delimiter ?? '.' })
    }
    if (Array.isArray(node.children)) stack.push(...node.children)
  }
  return out
}

/** The first and last source line of every top-level block the 0.2 engine reads in `src`. */
export function blocks02(src: string): [number, number][] {
  const tree = parse02(src, { positions: true }) as { children: { pos?: { startLine: number; endLine: number } }[] }
  const out: [number, number][] = []
  for (const child of tree.children) if (child.pos !== undefined) out.push([child.pos.startLine, child.pos.endLine])
  return out
}

/** The first and last source line of every top-level abbreviation definition the 0.2 engine reads in `src`. */
export function abbreviationDefs02(src: string): [number, number][] {
  const tree = parse02(src, { positions: true }) as { children: { type: string; pos?: { startLine: number; endLine: number } }[] }
  const out: [number, number][] = []
  for (const child of tree.children) {
    if (child.type === 'abbreviation_def' && child.pos !== undefined) out.push([child.pos.startLine, child.pos.endLine])
  }
  return out
}

const LITERAL_02 = new Set(['code', 'code_block', 'raw_block', 'raw_inline', 'math', 'literal_inline', 'comment', 'frontmatter'])

/** The ranges of `src`, in UTF-16 offsets, that the 0.2 engine reads as code, comment or other literal text. */
export function literalRanges02(src: string): [number, number][] {
  const out: [number, number][] = []
  const stack: Node[] = [parse02(src, { positions: true })]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.pos !== undefined && LITERAL_02.has(node.type)) {
      // The range of a code block runs on through its caption, which is prose.
      const caption = node.type === 'code_block' ? node.caption : undefined
      out.push([node.pos.startOffset, caption?.pos?.startOffset ?? node.pos.endOffset])
    }
    forEachSlot(node, (nodes) => { for (const child of nodes) stack.push(child) })
  }
  const units = byteTable(src)
  return out.map(([start, end]) => [units[start] ?? src.length, units[end] ?? src.length])
}

/** The UTF-16 offset of every UTF-8 offset of `src` at which a character starts, one entry past the end. */
function byteTable(src: string): number[] {
  const table: number[] = []
  let byte = 0
  for (let unit = 0; unit < src.length; unit++) {
    table[byte] = unit
    byte += unitBytes(src, unit)
  }
  table[byte] = src.length
  return table
}
