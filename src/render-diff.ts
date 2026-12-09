// C2-H-219 to C2-H-222: a readable HTML change view over two resolved trees.
import { type CaptionNode, type DefinitionListNode, type DocumentNode, type Inline, type ListItemNode, type ListNode,
  type Node } from './ast.ts'
import { treesEqual } from './ast-json.ts'
import { render, renderTree, resolveDiffView, type ResolvedTree } from './api.ts'
import { type OutputNode } from './extensions/output.ts'
import { type ExtensionRenderer } from './extensions/types.ts'
import { DIFF_PUNCTUATION_RANGES } from './diff-punctuation.ts'
import { escapeText } from './html-attributes.ts'
import { readOptions, type RenderOptions } from './options.ts'
import { profiledNotes } from './profile.ts'
import { inRanges, isLetter, isMark, isNumber } from './unicode.ts'

const OPEN_INS = '<ins class="carve-diff">'
const OPEN_DEL = '<del class="carve-diff">'
const CLOSE_INS = '</ins>'
const CLOSE_DEL = '</del>'
const IGNORED = new Set(['pos', 'segments', 'srcByteLength', 'generatedId'])
const CHILD_KEYS = new Set(['children', 'fallback', 'title', 'short', 'prefix', 'suffix'])

type Kind = 'same' | 'pair' | 'old' | 'new'
interface Step<T> { kind: Kind, old?: T, next?: T }

function normalized(value: unknown, fields: ReadonlySet<string> = IGNORED): unknown {
  if (Array.isArray(value)) return value.map((part) => normalized(part, fields))
  if (value === null || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, part] of Object.entries(value)) if (!fields.has(key)) out[key] = normalized(part, fields)
  return out
}

function equal(a: unknown, b: unknown, fields: ReadonlySet<string> = IGNORED): boolean {
  if (fields === IGNORED && typeof a === 'object' && a !== null && 'type' in a &&
    typeof b === 'object' && b !== null && 'type' in b) return treesEqual(a as Node, b as Node)
  return JSON.stringify(normalized(a, fields)) === JSON.stringify(normalized(b, fields))
}

function compatible(a: Node, b: Node): boolean {
  if (a.type !== b.type) return false
  const omit = new Set([...IGNORED, ...CHILD_KEYS])
  if (a.type === 'text') omit.add('value')
  return treesEqual(normalized(a, omit) as Node, normalized(b, omit) as Node)
}

function scores<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): Uint32Array {
  const width = next.length + 1
  const score = new Uint32Array((old.length + 1) * width)
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = next.length - 1; j >= 0; j--) {
      score[i * width + j] = same(old[i]!, next[j]!) ? 1 + score[(i + 1) * width + j + 1]!
        : Math.max(score[(i + 1) * width + j]!, score[i * width + j + 1]!)
    }
  }
  return score
}

function nextAnchor<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean,
  score: Uint32Array, i: number, j: number): [number, number] | null {
  const width = next.length + 1
  const left = score[i * width + j]!
  for (let oi = i; oi < old.length; oi++) {
    if (score[oi * width + j]! < left) break
    for (let nj = j; nj < next.length; nj++) {
      if (same(old[oi]!, next[nj]!) && score[(oi + 1) * width + nj + 1]! === left - 1) return [oi, nj]
    }
  }
  return null
}

/** LCS with the earliest old sequence, then the earliest new sequence. */
function matrixAnchors<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): [number, number][] {
  const score = scores(old, next, same)
  const result: [number, number][] = []
  let i = 0
  let j = 0
  while (score[i * (next.length + 1) + j]! > 0) {
    const pair = nextAnchor(old, next, same, score, i, j)
    if (pair === null) break
    result.push(pair)
    i = pair[0] + 1
    j = pair[1] + 1
  }
  return result
}

/** Two direction bits per cell and two score rows keep long alignments within practical memory. */
function packedDirections<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): Uint8Array {
  const width = next.length
  const directions = new Uint8Array(Math.ceil(old.length * width / 4))
  let following = new Uint32Array(width + 1)
  let current = new Uint32Array(width + 1)
  for (let i = old.length - 1; i >= 0; i--) {
    let canMatchRight = false
    for (let j = width - 1; j >= 0; j--) {
      const diagonal = same(old[i]!, next[j]!)
      const value = diagonal ? following[j + 1]! + 1 : Math.max(following[j]!, current[j + 1]!)
      current[j] = value
      const canMatch: boolean = diagonal || (value === current[j + 1]! && canMatchRight)
      const at = i * width + j
      directions[at >> 2] = (directions[at >> 2] ?? 0) |
        ((diagonal ? 2 : canMatch ? 1 : 0) << ((at & 3) * 2))
      canMatchRight = canMatch
    }
    const swap = following
    following = current
    current = swap
  }
  return directions
}

function readPackedAnchors(directions: Uint8Array, oldLength: number, width: number): [number, number][] {
  const result: [number, number][] = []
  let i = 0
  let j = 0
  while (i < oldLength && j < width) {
    const at = i * width + j
    const direction = (directions[at >> 2]! >> ((at & 3) * 2)) & 3
    if (direction === 2) { result.push([i, j]); i++; j++ }
    else if (direction === 1) j++
    else i++
  }
  return result
}

function packedAnchors<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): [number, number][] {
  return readPackedAnchors(packedDirections(old, next, same), old.length, next.length)
}

function anchors<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): [number, number][] {
  return old.length * next.length > 4_000_000 ? packedAnchors(old, next, same) : matrixAnchors(old, next, same)
}

/** Pair compatible nodes in each gap; leave incompatible nodes as whole-node changes. */
function gap<T>(old: readonly T[], next: readonly T[], canPair: (a: T, b: T) => boolean): Step<T>[] {
  const out: Step<T>[] = []
  let search = 0
  const paired = new Set<number>()
  for (let i = 0; i < old.length; i++) {
    let match = -1
    for (let j = search; j < next.length; j++) if (!paired.has(j) && canPair(old[i]!, next[j]!)) { match = j; break }
    if (match < 0) { out.push({ kind: 'old', old: old[i]! }); continue }
    for (let j = search; j < match; j++) out.push({ kind: 'new', next: next[j]! })
    out.push({ kind: 'pair', old: old[i]!, next: next[match]! })
    paired.add(match)
    search = match + 1
  }
  for (let j = search; j < next.length; j++) if (!paired.has(j)) out.push({ kind: 'new', next: next[j]! })
  return out
}

function alignCore<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean,
  canPair: (a: T, b: T) => boolean): Step<T>[] {
  const out: Step<T>[] = []
  let oi = 0
  let ni = 0
  for (const [o, n] of anchors(old, next, same)) {
    out.push(...gap(old.slice(oi, o), next.slice(ni, n), canPair))
    out.push({ kind: 'same', old: old[o]!, next: next[n]! })
    oi = o + 1; ni = n + 1
  }
  out.push(...gap(old.slice(oi), next.slice(ni), canPair))
  return out
}

function align<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean,
  canPair: (a: T, b: T) => boolean): Step<T>[] {
  let head = 0
  while (head < old.length && head < next.length && same(old[head]!, next[head]!)) head++
  let tail = 0
  while (tail < old.length - head && tail < next.length - head &&
    same(old[old.length - 1 - tail]!, next[next.length - 1 - tail]!)) tail++
  const first = old.slice(0, head).map((item, index) => ({ kind: 'same' as const, old: item, next: next[index]! }))
  const middle = alignCore(old.slice(head, old.length - tail), next.slice(head, next.length - tail), same, canPair)
  const last = old.slice(old.length - tail).map((item, index) =>
    ({ kind: 'same' as const, old: item, next: next[next.length - tail + index]! }))
  return [...first, ...middle, ...last]
}

/** C2-H-222: in an old-only region the `raw` output of a renderer is written as text. */
function inertOutput(output: OutputNode): OutputNode {
  if (typeof output !== 'object' || output === null) return output
  if (output.type === 'raw' && typeof output.html === 'string') return { type: 'text', value: output.html }
  if (output.type === 'element' && Array.isArray(output.children)) return { ...output, children: output.children.map(inertOutput) }
  if (output.type === 'fragment' && Array.isArray(output.children)) return { ...output, children: output.children.map(inertOutput) }
  return output
}

function safeRenderer(renderer: ExtensionRenderer): ExtensionRenderer {
  const { render, buildTime } = renderer
  return { version: renderer.version,
    ...(render === undefined ? {} : { render: (node, host) => inertOutput(render(node, host)) }),
    ...(buildTime === undefined ? {} : { buildTime: (node, host) => inertOutput(buildTime(node, host)) }) } satisfies ExtensionRenderer
}

function oldOptions(options: RenderOptions | undefined): RenderOptions {
  const renderers = Object.fromEntries(Object.entries(options?.renderers ?? {}).map(([name, renderer]) =>
    [name, safeRenderer(renderer)]))
  const codeBlockRenderer = options?.codeBlockRenderer === undefined || options.codeBlockRenderer === null ? null
    : (node: Parameters<NonNullable<RenderOptions['codeBlockRenderer']>>[0], defaultHtml: string) => {
      const html = options.codeBlockRenderer!(node, defaultHtml)
      return typeof html === 'string' ? escapeText(html) : html
    }
  return { ...options, rawHtml: false, codeBlockRenderer, renderers, roundtrip: false, sourceLines: false }
}

function liveOld(document: ResolvedTree, options: RenderOptions | undefined): ResolvedTree {
  return { ...document, settings: readOptions(options, 'render') }
}

function inert(html: string): string {
  return html.replace(/<[A-Za-z][^>]*>/g, (tag) =>
    tag.replace(/\s(?:id|name|data-carve-[\w-]+|data-source-[\w-]+)="[^"]*"/g, ''))
}

function sameRendered(before: string, after: string): boolean {
  return inert(before) === inert(after)
}

function fragment(document: ResolvedTree, node: Node, _options: RenderOptions | undefined, deleted = false): string {
  const input: ResolvedTree = { ...document, document: { ...document.document, children: [node] } as DocumentNode,
    resolution: { ...document.resolution, notes: [] } }
  const html = renderTree(input)
  return deleted ? inert(html) : html
}

function noteSection(resolved: ResolvedTree): string {
  if (resolved.resolution.notes.length === 0) return ''
  // Render the note host alone: authored raw HTML elsewhere can contain the same section tag.
  const directive = resolved.document.children.find(notesDirective)
  const children = directive?.type === 'directive' ? [{ ...directive, children: [] }] : []
  const html = renderTree({ ...resolved, document: { ...resolved.document, children } })
  const start = html.indexOf('<section role="doc-endnotes"')
  if (start < 0) return ''
  const tags = /<\/?section\b[^>]*>/g
  tags.lastIndex = start
  let depth = 0
  for (let match = tags.exec(html); match !== null; match = tags.exec(html)) {
    depth += match[0].startsWith('</') ? -1 : 1
    if (depth === 0) return html.slice(start, tags.lastIndex)
  }
  return ''
}

function diffNotes(old: ResolvedTree, next: ResolvedTree): string {
  const before = noteSection(old)
  const after = noteSection(next)
  if (before === after) return after
  return [blockMarker('old', inert(before)), blockMarker('new', after)].filter(Boolean).join('\n')
}

function inside(html: string): string {
  const start = html.indexOf('>') + 1
  const end = html.lastIndexOf('</')
  return start > 0 && end >= start ? html.slice(start, end) : html
}

function withInside(html: string, value: string): string {
  const start = html.indexOf('>') + 1
  const end = html.lastIndexOf('</')
  return start > 0 && end >= start ? html.slice(0, start) + value + html.slice(end) : html
}

function inlineFragment(document: ResolvedTree, node: Inline, options: RenderOptions | undefined, deleted = false): string {
  const wrapper = { type: 'paragraph', children: [node] } as Node
  return inside(fragment(document, wrapper, options, deleted))
}

function characterClass(char: string): number {
  const code = char.codePointAt(0)!
  if (isLetter(code) || isNumber(code) || isMark(code)) return 0
  if (/\p{White_Space}/u.test(char)) return 1
  if (inRanges(DIFF_PUNCTUATION_RANGES, code)) return 2
  return 3
}

function tokens(text: string): string[] {
  const result: string[] = []
  let last = -1
  for (const char of text) {
    const kind = characterClass(char)
    if (kind === last) result[result.length - 1] += char
    else result.push(char)
    last = kind
  }
  return result
}

function markInline(kind: 'old' | 'new', html: string): string {
  if (html === '') return ''
  return `${kind === 'old' ? OPEN_DEL : OPEN_INS}${html}${kind === 'old' ? CLOSE_DEL : CLOSE_INS}`
}

function textDiff(old: string, next: string, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const steps = align(tokens(old), tokens(next), (a, b) => a === b, () => false)
  let out = ''
  let pendingOld = ''
  let pendingNew = ''
  const flush = (): void => {
    out += markInline('old', pendingOld) + markInline('new', pendingNew)
    pendingOld = ''; pendingNew = ''
  }
  for (const step of steps) {
    if (step.kind === 'same') {
      flush()
      out += inlineFragment(nextDoc, { type: 'text', value: step.next! }, options)
    } else if (step.kind === 'old') pendingOld += inlineFragment(oldDoc, { type: 'text', value: step.old! }, options, true)
    else if (step.kind === 'new') pendingNew += inlineFragment(nextDoc, { type: 'text', value: step.next! }, options)
  }
  flush()
  return out
}

function pairedInline(a: Inline, b: Inline, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  if (a.type === 'text' && b.type === 'text') return textDiff(a.value, b.value, oldDoc, nextDoc, options)
  if (otherInlineSlotsDiffer(a, b)) return markInline('old', inlineFragment(oldDoc, a, options, true)) +
    markInline('new', inlineFragment(nextDoc, b, options))
  if ('children' in a && 'children' in b) {
    const html = inlineFragment(nextDoc, b, options)
    return withInside(html, inlineDiff(a.children as Inline[], b.children as Inline[], oldDoc, nextDoc, options))
  }
  return markInline('old', inlineFragment(oldDoc, a, options, true)) +
    markInline('new', inlineFragment(nextDoc, b, options))
}

function inlineStep(step: Step<Inline>, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const a = step.old
  const b = step.next
  if (step.kind === 'old' && a) return markInline('old', inlineFragment(oldDoc, a, options, true))
  if (step.kind === 'new' && b) return markInline('new', inlineFragment(nextDoc, b, options))
  if (step.kind === 'same' && a && b) {
    const before = inlineFragment(liveOld(oldDoc, options), a, options)
    const after = inlineFragment(nextDoc, b, options)
    return sameRendered(before, after) ? after : markInline('old', inlineFragment(oldDoc, a, options, true)) +
      markInline('new', after)
  }
  return a && b ? pairedInline(a, b, oldDoc, nextDoc, options) : ''
}

function otherInlineSlotsDiffer(a: Inline, b: Inline): boolean {
  const slots = ['fallback', 'title', 'short', 'prefix', 'suffix'] as const
  const left = a as unknown as Record<string, unknown>
  const right = b as unknown as Record<string, unknown>
  return slots.some((slot) => !equal(left[slot], right[slot]))
}

function inlineDiff(old: readonly Inline[], next: readonly Inline[], oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  return align(old, next, equal, compatible).map((step) => inlineStep(step, oldDoc, nextDoc, options)).join('')
}

function blockMarker(kind: 'old' | 'new', html: string): string {
  if (html === '') return ''
  const open = kind === 'old' ? OPEN_DEL : OPEN_INS
  const close = kind === 'old' ? CLOSE_DEL : CLOSE_INS
  const content = html.split('\n').map((line) => /^\s*</.test(line) && !line.startsWith('</code>') ? `  ${line}` : line).join('\n')
  return `${open}\n${content}\n${close}`
}

function indentHtml(html: string, level: number): string {
  return html.split('\n').map((line) => /^\s*</.test(line) && !line.startsWith('</code>')
    ? '  '.repeat(level) + line : line).join('\n')
}

function cellInlines(node: Node | undefined): Inline[] | null {
  if (node?.type !== 'table_cell') return null
  if (node.children.length !== 1) return null
  const first = node.children[0]
  return first?.type === 'cell_paragraph' || first?.type === 'paragraph' ? first.children : null
}

function rowHtml(table: Node, group: Node, row: Node, document: ResolvedTree,
  options: RenderOptions | undefined, deleted = false): string {
  if (table.type !== 'table' || !('children' in group)) return ''
  const oneGroup = { ...group, children: [row] }
  const oneTable = { ...table, children: table.children.map((part) => part === group ? oneGroup : part) } as Node
  const html = fragment(document, oneTable, options, deleted)
  const tag = group.type === 'table_head' ? 'thead' : group.type === 'table_body' ? 'tbody' : 'tfoot'
  const section = html.slice(html.indexOf(`<${tag}`))
  const start = section.indexOf('<tr')
  const end = section.indexOf('</tr>', start) + 5
  return start < 0 || end < 5 ? '' : section.slice(start, end)
}

function markRowCells(html: string, kind: 'old' | 'new'): string {
  return html.replace(/(<t[dh]\b[^>]*>)(.*?)(<\/t[dh]>)/gs,
    (_whole, open: string, body: string, close: string) => open + markCellContent(kind, body) + close)
}

function markCellContent(kind: 'old' | 'new', body: string): string {
  return body === '' ? (kind === 'old' ? OPEN_DEL + CLOSE_DEL : OPEN_INS + CLOSE_INS) : markInline(kind, body)
}

function cellHtmlParts(html: string): string[] {
  return Array.from(html.matchAll(/<t[dh]\b[^>]*>.*?<\/t[dh]>/gs), (match) => match[0])
}

function markedCell(html: string, kind: 'old' | 'new'): string {
  return html.replace(/^(<t[dh]\b[^>]*>)(.*?)(<\/t[dh]>)$/s,
    (_whole, open: string, body: string, close: string) => open + markCellContent(kind, body) + close)
}

function cellStep(step: Step<Node>, oldHtml: string, nextHtml: string, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string[] {
  if (step.kind === 'old') return [markedCell(oldHtml, 'old')]
  if (step.kind === 'new') return [markedCell(nextHtml, 'new')]
  if (step.kind === 'same' && sameRendered(oldHtml, nextHtml)) return [nextHtml]
  const a = cellInlines(step.old)
  const b = cellInlines(step.next)
  if (a === null || b === null) return [markedCell(oldHtml, 'old'), markedCell(nextHtml, 'new')]
  return [nextHtml.replace(/^(<t[dh]\b[^>]*>)(.*?)(<\/t[dh]>)$/s,
    (_whole, open: string, _body: string, close: string) =>
      open + inlineDiff(a, b, oldDoc, nextDoc, options) + close)]
}

function pairedRowHtml(old: Node, next: Node, oldTable: Node, nextTable: Node, oldGroup: Node, nextGroup: Node,
  oldDoc: ResolvedTree, nextDoc: ResolvedTree, options: RenderOptions | undefined): string {
  const before = rowHtml(oldTable, oldGroup, old, oldDoc, options, true)
  const after = rowHtml(nextTable, nextGroup, next, nextDoc, options)
  if (old.type !== 'table_row' || next.type !== 'table_row') return after
  const left = old.children.filter((cell) => cell.span === undefined)
  const right = next.children.filter((cell) => cell.span === undefined)
  const oldParts = cellHtmlParts(before)
  const nextParts = cellHtmlParts(after)
  if (oldParts.length !== left.length || nextParts.length !== right.length) return after
  let oi = 0
  let ni = 0
  const cells: string[] = []
  for (const step of align(left, right, equal, compatible)) {
    const oldHtml = step.old === undefined ? '' : oldParts[oi++]!
    const nextHtml = step.next === undefined ? '' : nextParts[ni++]!
    cells.push(...cellStep(step, oldHtml, nextHtml, oldDoc, nextDoc, options))
  }
  const first = after.search(/<t[dh]\b/)
  const lastCell = nextParts.at(-1)
  const last = lastCell === undefined ? -1 : after.lastIndexOf(lastCell)
  const end = last < 0 ? -1 : last + lastCell!.length
  return first < 0 || end < 0 ? after : after.slice(0, first) + cells.join('') + after.slice(end)
}

function changedRows(old: Node, next: Node, oldTable: Node, nextTable: Node, oldGroup: Node, nextGroup: Node,
  oldDoc: ResolvedTree, nextDoc: ResolvedTree, options: RenderOptions | undefined): string[] {
  const left = 'children' in old ? old.children.length : 0
  const right = 'children' in next ? next.children.length : 0
  if (left === right) return [pairedRowHtml(old, next, oldTable, nextTable, oldGroup, nextGroup, oldDoc, nextDoc, options)]
  return [markRowCells(rowHtml(oldTable, oldGroup, old, oldDoc, options, true), 'old'),
    markRowCells(rowHtml(nextTable, nextGroup, next, nextDoc, options), 'new')]
}

function groupRows(oldTable: Node, nextTable: Node, oldGroup: Node, nextGroup: Node,
  oldDoc: ResolvedTree, nextDoc: ResolvedTree, options: RenderOptions | undefined): string[] {
  const a = 'children' in oldGroup ? oldGroup.children as Node[] : []
  const b = 'children' in nextGroup ? nextGroup.children as Node[] : []
  const result: string[] = []
  for (const step of align(a, b, equal, compatible)) {
    if (step.kind === 'old' && step.old) result.push(markRowCells(
      rowHtml(oldTable, oldGroup, step.old, oldDoc, options, true), 'old'))
    else if (step.kind === 'new' && step.next) result.push(markRowCells(
      rowHtml(nextTable, nextGroup, step.next, nextDoc, options), 'new'))
    else if (step.kind === 'same' && step.old && step.next) {
      const before = rowHtml(oldTable, oldGroup, step.old, liveOld(oldDoc, options), options)
      const after = rowHtml(nextTable, nextGroup, step.next, nextDoc, options)
      result.push(sameRendered(before, after) ? after : pairedRowHtml(step.old, step.next, oldTable, nextTable,
        oldGroup, nextGroup, oldDoc, nextDoc, options))
    }
    else if (step.old && step.next) result.push(...changedRows(step.old, step.next, oldTable, nextTable,
      oldGroup, nextGroup, oldDoc, nextDoc, options))
  }
  return result
}

function renderGroup(name: 'table_head' | 'table_body' | 'table_foot', rows: readonly string[]): string {
  const tag = name === 'table_head' ? 'thead' : name === 'table_body' ? 'tbody' : 'tfoot'
  return `  <${tag}>\n${rows.map((row) => indentHtml(row, 2)).join('\n')}\n  </${tag}>`
}

function insertGroup(html: string, name: 'table_head' | 'table_body' | 'table_foot', rows: readonly string[]): string {
  const anchor = name === 'table_head' ? /^  <(?:tbody|tfoot)\b/m : name === 'table_body' ? /^  <tfoot\b/m : null
  const group = renderGroup(name, rows)
  if (anchor !== null && anchor.test(html)) return html.replace(anchor, (match) => `${group}\n${match}`)
  return html.replace('</table>', `${group}\n</table>`)
}

function tableDiff(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  let html = fragment(nextDoc, next, options)
  if (old.type !== 'table' || next.type !== 'table') return html
  for (const name of ['table_head', 'table_body', 'table_foot'] as const) {
    const oldGroup = old.children.find((part) => part.type === name)
    const nextGroup = next.children.find((part) => part.type === name)
    if (oldGroup === undefined && nextGroup === undefined) continue
    const tag = name === 'table_head' ? 'thead' : name === 'table_body' ? 'tbody' : 'tfoot'
    const pattern = new RegExp(`(<${tag}\\b[^>]*>)(.*?)(<\\/${tag}>)`, 's')
    const empty = { type: name, children: [] } as Node
    const rows = groupRows(old, next, oldGroup ?? empty, nextGroup ?? empty, oldDoc, nextDoc, options)
    if (nextGroup === undefined) html = insertGroup(html, name, rows)
    else html = html.replace(pattern, (_whole, open: string, _body: string, close: string) =>
      `${open}\n${rows.map((row) => indentHtml(row, 2)).join('\n')}\n  ${close}`)
  }
  return html
}

function captionOf(node: Node): CaptionNode | undefined {
  return 'caption' in node ? node.caption : undefined
}

function captionInlines(caption: CaptionNode): Inline[] | null {
  const child = caption.children.length === 1 ? caption.children[0] : undefined
  return child?.type === 'paragraph' ? child.children : null
}

function captionSlotDiff(html: string, old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const a = captionOf(old)
  const b = captionOf(next)
  if (a === undefined || b === undefined) return html
  const found = /(<(?:caption|figcaption)\b[^>]*>)([\s\S]*?)(<\/(?:caption|figcaption)>)/.exec(html)
  if (found === null) return html
  const liveOldHtml = fragment(liveOld(oldDoc, options), old, options)
  const liveOldCaption = /<(?:caption|figcaption)\b[^>]*>([\s\S]*?)<\/(?:caption|figcaption)>/.exec(liveOldHtml)
  if (equal(a, b) && liveOldCaption !== null && sameRendered(liveOldCaption[1]!, found[2]!)) return html
  const oldHtml = fragment(oldDoc, old, options, true)
  const oldFound = /<(?:caption|figcaption)\b[^>]*>([\s\S]*?)<\/(?:caption|figcaption)>/.exec(oldHtml)
  const oldText = captionInlines(a)
  const nextText = captionInlines(b)
  const content = oldText !== null && nextText !== null
    ? inlineDiff(oldText, nextText, oldDoc, nextDoc, options)
    : markInline('old', oldFound?.[1] ?? '') + markInline('new', found[2]!)
  return html.replace(found[0], found[1]! + content + found[3]!)
}

function definitionElement(list: DefinitionListNode, child: DefinitionListNode['children'][number], document: ResolvedTree,
  options: RenderOptions | undefined,
  deleted = false): string {
  const html = fragment(document, { ...list, children: [child] }, options, deleted)
  const tag = child.type === 'definition_term' ? 'dt' : child.type === 'definition_description' ? 'dd' : null
  if (tag === null) return html.slice(html.indexOf('>') + 1, html.lastIndexOf('</dl>')).trim()
  return new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`).exec(html)?.[0] ?? ''
}

function markedDefinition(html: string, kind: 'old' | 'new'): string {
  return withInside(html, markInline(kind, inside(html)))
}

function definitionInlines(node: DefinitionListNode['children'][number]): Inline[] | null {
  if (node.type === 'definition_term') return node.children
  if (node.type !== 'definition_description') return null
  const child = node.children.length === 1 ? node.children[0] : undefined
  return child?.type === 'paragraph' ? child.children : null
}

function pairedDefinition(a: DefinitionListNode['children'][number], b: DefinitionListNode['children'][number],
  oldHtml: string, nextHtml: string, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string[] {
  const oldText = definitionInlines(a)
  const nextText = definitionInlines(b)
  if (oldText !== null && nextText !== null && !nextHtml.includes('<p')) {
    return [withInside(nextHtml, inlineDiff(oldText, nextText, oldDoc, nextDoc, options))]
  }
  return [markedDefinition(oldHtml, 'old'), markedDefinition(nextHtml, 'new')]
}

function definitionStep(step: Step<DefinitionListNode['children'][number]>, old: DefinitionListNode,
  next: DefinitionListNode, oldDoc: ResolvedTree, nextDoc: ResolvedTree, options: RenderOptions | undefined): string[] {
  const a = step.old
  const b = step.next
  if (a === undefined && b === undefined) return []
  const oldHtml = a === undefined ? '' : definitionElement(old, a, oldDoc, options, true)
  const nextHtml = b === undefined ? '' : definitionElement(next, b, nextDoc, options)
  if (step.kind === 'same' && a && b) {
    const before = definitionElement(old, a, liveOld(oldDoc, options), options)
    return sameRendered(before, nextHtml) ? [nextHtml] : pairedDefinition(a, b, oldHtml, nextHtml, oldDoc, nextDoc, options)
  }
  if (step.kind === 'old') return [markedDefinition(oldHtml, 'old')]
  if (step.kind === 'new') return [markedDefinition(nextHtml, 'new')]
  return a !== undefined && b !== undefined
    ? pairedDefinition(a, b, oldHtml, nextHtml, oldDoc, nextDoc, options) : []
}

function definitionDiff(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const html = fragment(nextDoc, next, options)
  if (old.type !== 'definition_list' || next.type !== 'definition_list') return html
  const body = align(old.children, next.children, equal, compatible)
    .flatMap((step) => definitionStep(step, old, next, oldDoc, nextDoc, options))
  return withInside(html, `\n${body.map((item) => indentHtml(item, 1)).join('\n')}\n`)
}

function replaceTextElement(html: string, value: string): string {
  const match = /<(p|h[1-6]|li|dt|dd)\b[^>]*>/.exec(html)
  if (match === null) return withInside(html, value)
  const start = match.index + match[0].length
  const end = html.indexOf(`</${match[1]}>`, start)
  return end < 0 ? html : html.slice(0, start) + value + html.slice(end)
}

function itemText(node: Node | undefined): Inline[] | null {
  if (node?.type !== 'list_item') return null
  const first = node.children[0]
  return first?.type === 'paragraph' ? first.children : null
}

function listItemHtml(list: Node, item: Node, document: ResolvedTree, options: RenderOptions | undefined,
  deleted = false): string {
  if (list.type !== 'list' || item.type !== 'list_item') return ''
  const html = fragment(document, { ...list, children: [item] }, options, deleted)
  const start = html.indexOf('<li')
  const end = html.lastIndexOf('</li>') + 5
  return start < 0 || end < 5 ? '' : html.slice(start, end)
}

function markedItem(html: string, kind: 'old' | 'new'): string {
  const start = html.indexOf('>') + 1
  const end = html.lastIndexOf('</li>')
  if (start < 1 || end < start) return html
  return html.slice(0, start) + markInline(kind, html.slice(start, end)) + html.slice(end)
}

function pairedItem(oldHtml: string, nextHtml: string): string {
  return withInside(nextHtml, markInline('old', inside(oldHtml)) + markInline('new', inside(nextHtml)))
}

function nestedItemDiff(a: ListItemNode, b: ListItemNode, nextHtml: string, oldDoc: ResolvedTree,
  nextDoc: ResolvedTree, options: RenderOptions | undefined): string {
  let content = blockSteps(a.children, b.children, oldDoc, nextDoc, options)
  if (!nextHtml.includes('<p')) content = content.replace(/^<p\b[^>]*>([\s\S]*?)<\/p>/, '$1')
  const control = /<input\b[^>]*>/.exec(nextHtml)?.[0]
  if (control !== undefined) content = content.startsWith('<p')
    ? content.replace(/^(<p\b[^>]*>)/, `$1${control} `) : `${control} ${content}`
  return withInside(nextHtml, indentHtml(content, 1))
}

function replaceItemText(html: string, value: string): string {
  const control = /<input\b[^>]*>/.exec(html)
  if (control === null) return replaceTextElement(html, value)
  const start = control.index + control[0].length
  const paragraphEnd = html.indexOf('</p>', start)
  const itemEnd = html.lastIndexOf('</li>')
  const end = paragraphEnd < 0 ? itemEnd : Math.min(paragraphEnd, itemEnd)
  if (end < start) return html
  const spacing = /^\s*/.exec(html.slice(start, end))?.[0] ?? ''
  return html.slice(0, start) + spacing + value + html.slice(end)
}

function listItemStep(step: Step<ListItemNode>, old: ListNode, next: ListNode, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string[] {
  const a = step.old
  const b = step.next
  if (step.kind === 'old' && a) return [markedItem(listItemHtml(old, a, oldDoc, options, true), 'old')]
  if (step.kind === 'new' && b) return [markedItem(listItemHtml(next, b, nextDoc, options), 'new')]
  if (step.kind === 'same' && a && b) {
    const before = listItemHtml(old, a, liveOld(oldDoc, options), options)
    const after = listItemHtml(next, b, nextDoc, options)
    if (sameRendered(before, after)) return [after]
  }
  if (!a || !b) return []
  if (a.children.length > 1 || b.children.length > 1) {
    return [nestedItemDiff(a, b, listItemHtml(next, b, nextDoc, options), oldDoc, nextDoc, options)]
  }
  const oldText = itemText(a)
  const newText = itemText(b)
  const html = listItemHtml(next, b, nextDoc, options)
  if (oldText !== null && newText !== null) {
    return [replaceItemText(html, inlineDiff(oldText, newText, oldDoc, nextDoc, options))]
  }
  return [pairedItem(listItemHtml(old, a, oldDoc, options, true), html)]
}

function listItemsHtml(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string[] {
  if (old.type !== 'list' || next.type !== 'list') return []
  const result: string[] = []
  let liveIndex = 0
  let removed = false
  for (const step of align(old.children, next.children, equal, compatible)) {
    const items = listItemStep(step, old, next, oldDoc, nextDoc, options)
    if (step.kind === 'old') removed = true
    if (step.next !== undefined) {
      const ordinal = (next.marker.start ?? 1) + liveIndex++
      if (removed && next.marker.kind === 'ordered') {
        result.push(...items.map((item) => item.replace(/^<li\b(?![^>]*\bvalue=)/, `<li value="${ordinal}"`)))
        continue
      }
    }
    result.push(...items)
  }
  return result
}

function listDiff(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const html = fragment(nextDoc, next, options)
  const first = html.indexOf('<li')
  const head = first < 0 ? -1 : html.lastIndexOf('\n', first) + 1
  const tail = html.lastIndexOf('</li>') + 5
  if (head < 0 || tail < 5) return html
  const items = listItemsHtml(old, next, oldDoc, nextDoc, options)
  return html.slice(0, head) + items.map((item) => item.split('\n').map((line) => `  ${line}`).join('\n')).join('\n')
    + html.slice(tail)
}

function replaceQuoteBody(html: string, body: string): string {
  const start = html.indexOf('<blockquote')
  const open = start < 0 ? -1 : html.indexOf('>', start) + 1
  const close = html.lastIndexOf('</blockquote>')
  if (open < 1 || close < open) return html
  const prefix = html.slice(0, start)
  const level = Math.floor((/(?:^|\n)( *)$/.exec(prefix)?.[1]?.length ?? 0) / 2)
  return html.slice(0, open) + (body === '' ? '\n' : `\n${indentHtml(body, level + 1)}\n${'  '.repeat(level)}`)
    + html.slice(close)
}

function quoteDiff(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const html = fragment(nextDoc, next, options)
  if (old.type !== 'block_quote' || next.type !== 'block_quote') return html
  const a = old.children[0]
  const b = next.children[0]
  if (old.children.length === 1 && next.children.length === 1 &&
    a?.type === 'paragraph' && b?.type === 'paragraph' && !html.includes('\n')) {
    return replaceTextElement(html, inlineDiff(a.children, b.children, oldDoc, nextDoc, options))
  }
  const oldInner: ResolvedTree = { ...oldDoc, settings: { ...oldDoc.settings, sections: false } }
  const nextInner: ResolvedTree = { ...nextDoc, settings: { ...nextDoc.settings, sections: false } }
  return replaceQuoteBody(html, blockSteps(old.children, next.children, oldInner, nextInner, options))
}

function recursiveBlock(type: Node['type']): boolean {
  return type === 'paragraph' || type === 'heading' || type === 'block_quote' || type === 'list' ||
    type === 'table' || type === 'definition_list'
}

function renderBlockStep(step: Step<Node>, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  if (step.kind === 'old' && step.old) return blockMarker('old', fragment(oldDoc, step.old, options, true))
  if (step.kind === 'new' && step.next) return blockMarker('new', fragment(nextDoc, step.next, options))
  if (step.kind === 'same' && step.old && step.next) {
    const before = fragment(liveOld(oldDoc, options), step.old, options)
    const after = fragment(nextDoc, step.next, options)
    if (sameRendered(before, after)) return after
    return recursiveBlock(step.next.type) ? pairedBlock(step.old, step.next, oldDoc, nextDoc, options)
      : blockMarker('old', fragment(oldDoc, step.old, options, true)) + '\n' + blockMarker('new', after)
  }
  return step.old && step.next ? pairedBlock(step.old, step.next, oldDoc, nextDoc, options) : ''
}

function blockSteps(old: readonly Node[], next: readonly Node[], oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  return align(old, next, equal, compatible)
    .map((step) => renderBlockStep(step, oldDoc, nextDoc, options)).filter(Boolean).join('\n')
}

function headingSection(html: string): { open: string, heading: string } | null {
  const first = html.indexOf('\n')
  const last = html.lastIndexOf('\n')
  if (first < 0 || last <= first || !html.endsWith('</section>')) return null
  const heading = html.slice(first + 1, last).split('\n').map((line) => line.startsWith('  ') ? line.slice(2) : line).join('\n')
  return { open: html.slice(0, first), heading }
}

function closeSections(levels: number[], output: string[], through: number): void {
  while (levels.length > 0 && levels[levels.length - 1]! >= through) {
    levels.pop()
    output.push(`${'  '.repeat(levels.length)}</section>`)
  }
}

function appendHeadingStep(step: Step<Node>, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined, levels: number[], output: string[]): boolean {
  const next = step.next
  if (next?.type !== 'heading') return false
  const html = step.old === undefined ? fragment(nextDoc, next, options) : renderBlockStep(step, oldDoc, nextDoc, options)
  const section = headingSection(html)
  if (section === null) return false
  closeSections(levels, output, next.level)
  output.push(`${'  '.repeat(levels.length)}${section.open}`)
  levels.push(next.level)
  const heading = step.kind === 'new' ? blockMarker('new', section.heading) : section.heading
  output.push(indentHtml(heading, levels.length))
  return true
}

function documentSteps(old: readonly Node[], next: readonly Node[], oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const steps = align(old, next, equal, compatible)
  const noteHost = oldDoc.resolution.notes.length > 0 || nextDoc.resolution.notes.length > 0
    ? next.find(notesDirective) : undefined
  const atNoteHost = (step: Step<Node>): string => {
    const notes = diffNotes(oldDoc, nextDoc)
    return nextDoc.resolution.notes.length > 0 ? notes
      : [notes, renderBlockStep(step, oldDoc, nextDoc, options)].filter(Boolean).join('\n')
  }
  if (!nextDoc.settings.sections) return steps.map((step) => step.next === noteHost && noteHost !== undefined
    ? atNoteHost(step) : renderBlockStep(step, oldDoc, nextDoc, options)).filter(Boolean).join('\n')
  const output: string[] = []
  const levels: number[] = []
  for (const step of steps) {
    if (step.next === noteHost && noteHost !== undefined) {
      output.push(indentHtml(atNoteHost(step), levels.length))
      continue
    }
    if (appendHeadingStep(step, oldDoc, nextDoc, options, levels, output)) continue
    const html = renderBlockStep(step, oldDoc, nextDoc, options)
    if (html !== '') output.push(indentHtml(html, levels.length))
  }
  closeSections(levels, output, 0)
  return output.join('\n')
}

function notesDirective(node: Node | undefined): boolean {
  return node?.type === 'directive' && node.kind === 'footnotes'
}

function containsNestedType(node: Node, type: Node['type']): boolean {
  return 'children' in node && node.children.some((child) => child.type === type || containsNestedType(child, type))
}

function nestedBlockChange(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string | null {
  if (next.type !== 'table' && next.type !== 'definition_list') return null
  if (!containsNestedType(old, next.type) && !containsNestedType(next, next.type)) return null
  return blockMarker('old', fragment(oldDoc, old, options, true)) + '\n' +
    blockMarker('new', fragment(nextDoc, next, options))
}

function pairedBlock(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const nested = nestedBlockChange(old, next, oldDoc, nextDoc, options)
  if (nested !== null) return nested
  if (next.type === 'table') return captionSlotDiff(tableDiff(old, next, oldDoc, nextDoc, options),
    old, next, oldDoc, nextDoc, options)
  if (next.type === 'list') return listDiff(old, next, oldDoc, nextDoc, options)
  if (next.type === 'definition_list') return definitionDiff(old, next, oldDoc, nextDoc, options)
  if (next.type === 'block_quote') return captionSlotDiff(quoteDiff(old, next, oldDoc, nextDoc, options),
    old, next, oldDoc, nextDoc, options)
  if ('children' in old && 'children' in next &&
    (next.type === 'paragraph' || next.type === 'heading' || next.type === 'cell_paragraph')) {
    const html = fragment(nextDoc, next, options)
    if ((html.startsWith('<figure') || html.startsWith('<img')) && !equal(old.children, next.children)) {
      return blockMarker('old', fragment(oldDoc, old, options, true)) + '\n' + blockMarker('new', html)
    }
    const body = html.startsWith('<figure') ? html : replaceTextElement(html,
      inlineDiff(old.children as Inline[], next.children as Inline[], oldDoc, nextDoc, options))
    return captionSlotDiff(body, old, next, oldDoc, nextDoc, options)
  }
  return blockMarker('old', fragment(oldDoc, old, options, true)) + '\n' +
    blockMarker('new', fragment(nextDoc, next, options))
}

const HTML_TAG_START = /<\/?[A-Za-z]/g
const IDENTITY_ATTR = new RegExp(
  String.raw`(\s)(id|name|href|for|aria-labelledby|aria-describedby|` +
  String.raw`aria-controls|aria-owns|headers)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))`, 'gi')
const LIVE_ATTRIBUTES = ['id', 'name', 'href', 'for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns',
  'headers']

function htmlTagEnd(html: string, start: number): number {
  let quote = ''
  for (let at = start; at < html.length; at++) {
    const char = html[at]!
    if (quote !== '') { if (char === quote) quote = ''; continue }
    if (char === '"' || char === "'") quote = char
    else if (char === '>') return at + 1
  }
  return -1
}

function mapTag(tag: string, deleted: boolean[], visit: (tag: string) => string): string {
  if (/^<\/del\b/.test(tag)) { deleted.pop(); return tag }
  const hidden = deleted.at(-1) ?? false
  if (!/^<del\b/.test(tag)) return hidden ? tag : visit(tag)
  const generated = tag.includes('class="carve-diff"')
  deleted.push(hidden || generated)
  return hidden || generated ? tag : visit(tag)
}

function mapLiveTags(html: string, visit: (tag: string) => string): string {
  const deleted: boolean[] = []
  const output: string[] = []
  let last = 0
  for (let match = HTML_TAG_START.exec(html); match !== null; match = HTML_TAG_START.exec(html)) {
    const end = htmlTagEnd(html, match.index)
    if (end < 0) break
    output.push(html.slice(last, match.index), mapTag(html.slice(match.index, end), deleted, visit))
    last = end
    HTML_TAG_START.lastIndex = end
  }
  HTML_TAG_START.lastIndex = 0
  output.push(html.slice(last))
  return output.join('')
}

function identityValues(html: string): Map<string, string[]> {
  const values = new Map<string, string[]>(LIVE_ATTRIBUTES.map((name): [string, string[]] => [name, []]))
  mapLiveTags(html, (tag) => {
    for (const attr of tag.matchAll(IDENTITY_ATTR)) values.get(attr[2]!.toLowerCase())!.push(attr[3] ?? attr[4] ?? attr[5]!)
    return tag
  })
  return values
}

/** Use the after render's live targets when independent fragments reset a host renderer's allocator. */
function reconcileLiveAttributes(html: string, canonical: string): string {
  const expected = identityValues(canonical)
  const actual = identityValues(html)
  const seen = new Map<string, number>(LIVE_ATTRIBUTES.map((name): [string, number] => [name, 0]))
  return mapLiveTags(html, (tag) => tag.replace(IDENTITY_ATTR, (whole, space: string, name: string) => {
    const key = name.toLowerCase()
    const at = seen.get(key)!
    seen.set(key, at + 1)
    if (expected.get(key)!.length !== actual.get(key)!.length) return whole
    const quote = whole.includes('="') ? '"' : whole.includes("='") ? "'" : ''
    return `${space}${name}=${quote}${expected.get(key)![at]}${quote}`
  }))
}

/** Write the change from two trees as an HTML fragment under ordinary render options. */
export function renderDiff(before: DocumentNode, after: DocumentNode, options?: RenderOptions): string {
  const oldResolved = resolveDiffView(before, options)
  const next = resolveDiffView(after, options)
  if (equal(oldResolved.document, next.document)) return render(after, options)
  const nextResolved: ResolvedTree = { ...next, resolution: profiledNotes(next.document, next.resolution, next.settings) }
  const oldDoc: ResolvedTree = { ...oldResolved, settings: readOptions(oldOptions(options), 'render'),
    resolution: profiledNotes(oldResolved.document, oldResolved.resolution, oldResolved.settings) }
  const blocks = documentSteps(oldResolved.document.children, nextResolved.document.children, oldDoc, nextResolved, options)
  const notes = nextResolved.document.children.some(notesDirective) ? '' : diffNotes(oldDoc, nextResolved)
  return reconcileLiveAttributes([blocks, notes].filter(Boolean).join('\n'), render(after, options))
}
