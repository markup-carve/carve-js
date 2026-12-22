// C2-H-219 to C2-H-222: a readable HTML change view over two resolved trees.
import { type CaptionNode, type DefinitionListNode, type DocumentNode, type Inline, type ListItemNode, type ListNode,
  type Node } from './ast.ts'
import { withFallbacks } from './resolve-extension.ts'
import { treeKey, treesEqual } from './ast-json.ts'
import { render, renderTree, renderTreeOutput, resolveDiffView, type ResolvedTree } from './api.ts'
import { align, type Matcher, type Step } from './diff-align.ts'
import { DIFF_PUNCTUATION_RANGES } from './diff-punctuation.ts'
import { captureValues, displayValues } from './html-diff-values.ts'
import { comparableCode, DiffHighlights } from './html-highlights.ts'
import { FRAGMENT_DEPTHS } from './html.ts'
import { snapshot } from './snapshot.ts'
import { notesDirective, relativeNotes, sameNoteHtml, topBlocks } from './render-diff-notes.ts'
import { readOptions, type RenderOptions } from './options.ts'
import { closeSections, containsNestedType, headingSection, indentHtml, inside, recursiveBlock, replaceItemText,
  replaceTextElement, taskCheckbox, withInside } from './render-diff-layout.ts'
import { inert, safeRenderer } from './render-diff-inert.ts'
import { reconcileLiveAttributes } from './render-diff-live.ts'
import { profiledBlocks } from './profile.ts'
import { inRanges, isLetter, isMark, isNumber } from './unicode.ts'

const OPEN_INS = '<ins class="carve-diff">'
const OPEN_DEL = '<del class="carve-diff">'
const CLOSE_INS = '</ins>'
const CLOSE_DEL = '</del>'
const IGNORED = new Set(['pos', 'segments', 'srcByteLength', 'generatedId'])
const CHILD_KEYS = new Set(['children', 'fallback', 'title', 'short', 'prefix', 'suffix'])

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

const PAIR_IGNORED = new Set([...IGNORED, ...CHILD_KEYS])
const TEXT_PAIR_IGNORED = new Set([...PAIR_IGNORED, 'value'])

/** The fields C2-H-220 pairs on: all but child lists and the value of a text. */
function pairShape(node: Node): Node {
  return normalized(node, node.type === 'text' ? TEXT_PAIR_IGNORED : PAIR_IGNORED) as Node
}

function compatible(a: Node, b: Node): boolean {
  return a.type === b.type && treesEqual(pairShape(a), pairShape(b))
}

const NODES: Matcher<Node> = { same: equal, key: treeKey, canPair: compatible, pairKey: (node) => treeKey(pairShape(node)) }
const TOKENS: Matcher<string> = { same: (a, b) => a === b, key: (token) => token, canPair: () => false }

function oldOptions(options: RenderOptions | undefined, highlights?: DiffHighlights): RenderOptions {
  const renderers = Object.fromEntries(Object.entries(options?.renderers ?? {}).map(([name, renderer]) =>
    [name, safeRenderer(renderer)]))
  const codeBlockRenderer = highlights?.deleted ?? null
  return { ...options, rawHtml: false, codeBlockRenderer, renderers, roundtrip: false, sourceLines: false }
}

function liveOld(document: ResolvedTree, options: RenderOptions | undefined): ResolvedTree {
  return { ...document, settings: readOptions(options, 'renderDiff') }
}

function sameRendered(before: string, after: string): boolean {
  return comparableCode(inert(before)) === comparableCode(inert(after))
}

/** A resolved tree, with the number of sections open where a block of it is written. */
type PlacedTree = ResolvedTree & { depth?: number }

const atMargin = (document: PlacedTree): PlacedTree => ({ ...document, depth: 0 })

function fragment(document: ResolvedTree, node: Node, _options: RenderOptions | undefined, deleted = false): string {
  const html = placedFragment(document, node, 0)
  return deleted ? inert(html) : html
}

function placedFragment(document: ResolvedTree, node: Node, depth: number): string {
  const input: ResolvedTree = { ...document, document: { ...document.document, children: [node] } as DocumentNode,
    resolution: { ...document.resolution, notes: [] } }
  if (depth > 0) FRAGMENT_DEPTHS.set(input.document, depth)
  const html = renderTree(input)
  const raw = node.type === 'raw_block' || (node.type === 'include' && containsNestedType(node, 'raw_block'))
  return !raw && html === '  '.repeat(depth) ? '' : html
}

interface DiffView extends ResolvedTree {
  noteSection: string
  noteBody: string
  deletedNotes?: () => ReturnType<typeof relativeNotes>
}

function diffNotes(old: DiffView, next: DiffView): string {
  if (sameNoteHtml(old.noteSection, next.noteSection)) return next.noteSection
  return replacedBlock(inert(old.deletedNotes?.().noteSection ?? ''), next.noteSection)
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
  const steps = align(tokens(old), tokens(next), TOKENS)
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
  return align(old, next, NODES).map((step) => inlineStep(step, oldDoc, nextDoc, options)).join('')
}

/** An empty side (a block that renders nothing) writes no line. */
function replacedBlock(before: string, after: string): string {
  return [blockMarker('old', before), blockMarker('new', after)].filter(Boolean).join('\n')
}

function blockMarker(kind: 'old' | 'new', html: string, depth = 0): string {
  if (html === '') return ''
  const open = kind === 'old' ? OPEN_DEL : OPEN_INS
  const close = kind === 'old' ? CLOSE_DEL : CLOSE_INS
  const indent = '  '.repeat(depth)
  return `${indent}${open}\n${indentHtml(html, 1)}\n${indent}${close}`
}

/** A whole block on one side only. Its renderer sees the depth of its own document. */
function markedBlock(kind: 'old' | 'new', node: Node, document: PlacedTree, depth: number): string {
  const own = document.depth ?? 0
  const html = placedFragment(document, node, own)
  return blockMarker(kind, kind === 'old' ? indentHtml(inert(html), depth - own) : html, depth)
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
  for (const step of align(left, right, NODES)) {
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
  for (const step of align(a, b, NODES)) {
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
  if (tag === null) return indentHtml(html.slice(html.indexOf('>') + 1, html.lastIndexOf('</dl>')).trim(), -1)
  return indentHtml(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`).exec(html)?.[0] ?? '', -1)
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
  if (oldText !== null && nextText !== null && !/<p[\s>]/.test(nextHtml)) {
    return [withInside(nextHtml, inlineDiff(oldText, nextText, oldDoc, nextDoc, options))]
  }
  if (a.type === 'definition_description' && b.type === 'definition_description') {
    return [nestedBlocksDiff(a.children, b.children, false, nextHtml, oldDoc, nextDoc, options)]
  }
  return [markedDefinition(oldHtml, 'old'), markedDefinition(nextHtml, 'new')]
}

function wholeDefinition(kind: 'old' | 'new', node: DefinitionListNode['children'][number] | undefined, html: string,
  document: ResolvedTree, options: RenderOptions | undefined): string {
  return node?.type === 'definition_description'
    ? markedBlocks(kind, node.children, false, html, document, options) : markedDefinition(html, kind)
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
  if (step.kind === 'old') return [wholeDefinition('old', a, oldHtml, oldDoc, options)]
  if (step.kind === 'new') return [wholeDefinition('new', b, nextHtml, nextDoc, options)]
  return a !== undefined && b !== undefined
    ? pairedDefinition(a, b, oldHtml, nextHtml, oldDoc, nextDoc, options) : []
}

function definitionDiff(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const html = fragment(nextDoc, next, options)
  if (old.type !== 'definition_list' || next.type !== 'definition_list') return html
  const body = align(old.children, next.children, NODES)
    .flatMap((step) => definitionStep(step, old, next, oldDoc, nextDoc, options))
  return withInside(html, `\n${body.map((item) => indentHtml(item, 1)).join('\n')}\n`)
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
  // The item is kept relative to its own `<li>` column; `listDiff` places it.
  return start < 0 || end < 5 ? '' : indentHtml(html.slice(start, end), -1)
}

/** Headings below the document level render without a section wrapper. */
function withoutSections(document: ResolvedTree): ResolvedTree {
  return { ...document, settings: { ...document.settings, sections: false } }
}

const LEAD_PARAGRAPH = /^(<p\b[^>]*>)([\s\S]*?)<\/p>(?:\n|$)/

/**
 * Lifts the first paragraph of `b` onto the opening line, as text or (`element`) as its `<p>`, whatever steps come
 * before it. A lead with no old paragraph (inserted, or paired with another block) is marked inline; that old block
 * stays a deleted block (carve#7965).
 */
function liftedLead(a: readonly Node[], b: readonly Node[], element: boolean, oldDoc: ResolvedTree,
  nextDoc: ResolvedTree, options: RenderOptions | undefined): { first: string, rest: string } {
  const steps = align(a, b, NODES)
  const lead = steps.find((step) => step.next === b[0])
  const blocks = (skip?: Step<Node>, kept = ''): string => steps
    .map((step) => step === skip ? kept : renderBlockStep(step, oldDoc, nextDoc, options)).filter(Boolean).join('\n')
  const lifted = (open: string, text: string): string => element ? `${open}${text}</p>` : text
  if (lead?.next === undefined) return { first: '', rest: blocks() }
  if (lead.old?.type === 'paragraph') {
    const found = LEAD_PARAGRAPH.exec(renderBlockStep(lead, oldDoc, nextDoc, options))
    return found === null ? { first: '', rest: blocks() } : { first: lifted(found[1]!, found[2]!), rest: blocks(lead) }
  }
  const found = LEAD_PARAGRAPH.exec(fragment(nextDoc, lead.next, options))
  if (found === null) return { first: '', rest: blocks() }
  const kept = lead.old === undefined ? '' : blockMarker('old', fragment(oldDoc, lead.old, options, true))
  return { first: lifted(found[1]!, markInline('new', found[2]!)), rest: blocks(lead, kept) }
}

/**
 * The blocks of an item or description as render lays them out: the first paragraph on the opening line when render
 * puts it there, the other blocks one step in, the closing tag on its own line.
 */
function nestedBlocksDiff(a: readonly Node[], b: readonly Node[], task: boolean, nextHtml: string, oldDoc: ResolvedTree,
  nextDoc: ResolvedTree, options: RenderOptions | undefined): string {
  const open = /^<(li|dd)\b[^>]*>/.exec(nextHtml)
  if (open === null) return nextHtml
  const control = taskCheckbox(nextHtml, open[0].length, task)
  const lead = nextHtml.slice(open[0].length + (control?.length ?? 0)).replace(/^ /, '')
  const onLine = b[0]?.type === 'paragraph' && lead !== '' && !lead.startsWith('\n')
  const oldInner = withoutSections(oldDoc)
  const nextInner = withoutSections(nextDoc)
  let { first, rest } = onLine ? liftedLead(a, b, /^<p[\s>]/.test(lead), oldInner, nextInner, options)
    : { first: '', rest: blockSteps(a, b, oldInner, nextInner, options) }
  if (control !== undefined) {
    if (first !== '' || !/^<p[\s>]/.test(rest)) first = `${control} ${first}`
    else rest = rest.replace(/^(<p\b[^>]*>)/, `$1${control} `)
  }
  return `${open[0]}${first}${rest === '' ? '' : `\n${indentHtml(rest, 1)}\n`}</${open[1]}>`
}

/** A whole inserted or deleted item or description, marked block by block in render's layout (carve#7966). */
function markedBlocks(kind: 'old' | 'new', children: readonly Node[], task: boolean, html: string,
  document: ResolvedTree, options: RenderOptions | undefined): string {
  const open = /^<(li|dd)\b[^>]*>/.exec(html)
  if (open === null) return withInside(html, markInline(kind, inside(html)))
  const control = taskCheckbox(html, open[0].length, task)
  const lead = html.slice(open[0].length + (control?.length ?? 0)).replace(/^ /, '')
  const inner = withoutSections(document)
  const deleted = kind === 'old'
  const found = children[0]?.type === 'paragraph' && lead !== '' && !lead.startsWith('\n')
    ? LEAD_PARAGRAPH.exec(fragment(inner, children[0], options, deleted)) : null
  const checkbox = control === undefined ? '' : `${control} `
  let first = ''
  if (found === null) first = markInline(kind, checkbox)
  else if (/^<p[\s>]/.test(lead)) first = `${markInline(kind, checkbox)}${found[1]!}${markInline(kind, found[2]!)}</p>`
  else first = markInline(kind, `${checkbox}${found[2]!}`)
  const rest = children.slice(found === null ? 0 : 1)
    .map((child) => blockMarker(kind, fragment(inner, child, options, deleted))).filter(Boolean).join('\n')
  return `${open[0]}${first}${rest === '' ? '' : `\n${indentHtml(rest, 1)}\n`}</${open[1]}>`
}

function listItemStep(step: Step<ListItemNode>, old: ListNode, next: ListNode, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string[] {
  const a = step.old
  const b = step.next
  if (step.kind === 'old' && a) {
    return [markedBlocks('old', a.children, a.task !== undefined, listItemHtml(old, a, oldDoc, options, true), oldDoc, options)]
  }
  if (step.kind === 'new' && b) {
    return [markedBlocks('new', b.children, b.task !== undefined, listItemHtml(next, b, nextDoc, options), nextDoc, options)]
  }
  if (step.kind === 'same' && a && b) {
    const before = listItemHtml(old, a, liveOld(oldDoc, options), options)
    const after = listItemHtml(next, b, nextDoc, options)
    if (sameRendered(before, after)) return [after]
  }
  if (!a || !b) return []
  const oldText = itemText(a)
  const newText = itemText(b)
  if (a.children.length > 1 || b.children.length > 1 || oldText === null || newText === null) {
    return [nestedBlocksDiff(a.children, b.children, b.task !== undefined, listItemHtml(next, b, nextDoc, options), oldDoc,
      nextDoc, options)]
  }
  return [replaceItemText(listItemHtml(next, b, nextDoc, options), inlineDiff(oldText, newText, oldDoc, nextDoc, options),
    b.task !== undefined)]
}

function listItemsHtml(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string[] {
  if (old.type !== 'list' || next.type !== 'list') return []
  const result: string[] = []
  let liveIndex = 0
  let removed = false
  for (const step of align(old.children, next.children, NODES)) {
    const items = listItemStep(step, old, next, oldDoc, nextDoc, options)
    if (step.kind === 'old') removed = true
    if (step.next !== undefined) {
      const ordinal = (next.marker.start ?? 1) + liveIndex++
      if (removed && next.marker.kind === 'ordered') {
        const hasValue = step.next.attrs?.keyValues?.some(([key]) => key === 'value') ?? false
        result.push(...items.map((item) => hasValue || !item.startsWith('<li') ? item
          : `<li value="${ordinal}"${item.slice(3)}`))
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
  return html.slice(0, head) + items.map((item) => indentHtml(item, 1)).join('\n') + html.slice(tail)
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
    a?.type === 'paragraph' && b?.type === 'paragraph' && /^<blockquote\b[^>]*><p\b/.test(html)) {
    return replaceTextElement(html, inlineDiff(a.children, b.children, oldDoc, nextDoc, options))
  }
  return replaceQuoteBody(html, blockSteps(old.children, next.children, withoutSections(oldDoc),
    withoutSections(nextDoc), options))
}

/** Renderers read the depth and raw HTML keeps its columns, so an unchanged block is written inside its sections. */
function sameBlock(old: Node, next: Node, oldDoc: PlacedTree, nextDoc: PlacedTree, options: RenderOptions | undefined): string {
  const depth = nextDoc.depth ?? 0
  const { rawHtml, renderers } = nextDoc.settings
  const restore = rawHtml || Object.keys(renderers).length > 0 ? snapshot(next) : null
  // Another depth alone is no change of the block.
  const shared = restore !== null && oldDoc.depth === depth ? depth : 0
  const before = placedFragment(liveOld(oldDoc, options), old, shared)
  const after = placedFragment(nextDoc, next, shared)
  const same = sameRendered(before, after)
  if (same && (restore === null || shared === depth)) return indentHtml(after, depth - shared)
  restore?.()
  return same ? placedFragment(nextDoc, next, depth) : changedBlock(old, next, oldDoc, nextDoc, options)
}

/** A block marked inside is put together from its parts, which stand at no depth of their own. */
function changedBlock(old: Node, next: Node, oldDoc: PlacedTree, nextDoc: PlacedTree, options: RenderOptions | undefined): string {
  const depth = nextDoc.depth ?? 0
  if (recursiveBlock(next.type)) return indentHtml(pairedBlock(old, next, atMargin(oldDoc), atMargin(nextDoc), options), depth)
  return [markedBlock('old', old, oldDoc, depth), markedBlock('new', next, nextDoc, depth)].filter(Boolean).join('\n')
}

function renderBlockStep({ kind, old, next }: Step<Node>, oldDoc: PlacedTree, nextDoc: PlacedTree,
  options: RenderOptions | undefined): string {
  if (kind === 'old' && old) return markedBlock('old', old, oldDoc, nextDoc.depth ?? 0)
  if (kind === 'new' && next) return markedBlock('new', next, nextDoc, nextDoc.depth ?? 0)
  if (!old || !next) return ''
  return (kind === 'same' ? sameBlock : changedBlock)(old, next, oldDoc, nextDoc, options)
}

function blockSteps(old: readonly Node[], next: readonly Node[], oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  return align(old, next, NODES)
    .map((step) => renderBlockStep(step, oldDoc, nextDoc, options)).filter(Boolean).join('\n')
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

function placementBody(step: Step<Node>, oldHost: Node | undefined, oldDoc: DiffView, nextDoc: DiffView,
  options: RenderOptions | undefined): string {
  const after = nextDoc.noteBody
  if (!oldHost || step.old !== oldHost) return blockMarker('new', after)
  if (sameNoteHtml(oldDoc.noteBody, after)) return after
  if (oldHost.type === 'directive' && step.next?.type === 'directive') {
    return blockSteps(oldHost.children, step.next.children, withoutSections(oldDoc), withoutSections(nextDoc), options)
  }
  return replacedBlock(inert(oldDoc.deletedNotes?.().noteBody ?? ''), after)
}

function documentSteps(old: readonly Node[], next: readonly Node[], oldDoc: DiffView, nextDoc: DiffView,
  options: RenderOptions | undefined): string {
  const steps = align(old, next, NODES)
  const noteHost = oldDoc.noteSection || nextDoc.noteSection
    ? next.find(notesDirective) : undefined
  const oldHost = oldDoc.noteSection ? old.find(notesDirective) : undefined
  const atNoteHost = (step: Step<Node>): string => {
    const notes = diffNotes(oldDoc, nextDoc)
    if (!nextDoc.noteSection) return [notes, renderBlockStep(step, oldDoc, nextDoc, options)].filter(Boolean).join('\n')
    const body = placementBody(step, oldHost, oldDoc, nextDoc, options)
    return [body, notes].filter(Boolean).join('\n')
  }
  const writeStep = (step: Step<Node>, oldDepth: number, depth: number): string => {
    if (noteHost && step.next === noteHost) return indentHtml(atNoteHost(step), depth)
    if (oldHost && step.old === oldHost && !step.next) {
      return indentHtml(blockMarker('old', inert(oldDoc.deletedNotes?.().noteBody ?? '')), depth)
    }
    return renderBlockStep(step, { ...oldDoc, depth: oldDepth }, { ...nextDoc, depth }, options)
  }
  if (!nextDoc.settings.sections) return steps.map(step => writeStep(step, 0, 0)).filter(Boolean).join('\n')
  const output: string[] = []
  const levels: number[] = []
  const oldLevels: number[] = []
  for (const step of steps) {
    if (step.old?.type === 'heading') {
      closeSections(oldLevels, [], step.old.level)
      oldLevels.push(step.old.level)
    }
    if (appendHeadingStep(step, oldDoc, nextDoc, options, levels, output)) continue
    const html = writeStep(step, oldLevels.length, levels.length)
    if (html !== '') output.push(html)
  }
  closeSections(levels, output, 0)
  return output.join('\n')
}

function nestedBlockChange(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string | null {
  if (next.type !== 'table' && next.type !== 'definition_list') return null
  if (!containsNestedType(old, next.type) && !containsNestedType(next, next.type)) return null
  return replacedBlock(fragment(oldDoc, old, options, true), fragment(nextDoc, next, options))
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
      return replacedBlock(fragment(oldDoc, old, options, true), html)
    }
    const body = html.startsWith('<figure') ? html : replaceTextElement(html,
      inlineDiff(old.children as Inline[], next.children as Inline[], oldDoc, nextDoc, options))
    return captionSlotDiff(body, old, next, oldDoc, nextDoc, options)
  }
  return replacedBlock(fragment(oldDoc, old, options, true), fragment(nextDoc, next, options))
}

/** Write the change from two trees as an HTML fragment under ordinary render options. */
export function renderDiff(before: DocumentNode, after: DocumentNode, options?: RenderOptions): string {
  let oldResolved = resolveDiffView(before, options)
  let next = resolveDiffView(after, options)
  if (equal(oldResolved.document, next.document)) return render(after, options)
  let highlights: DiffHighlights | undefined
  if (options?.codeBlockRenderer) {
    highlights = new DiffHighlights(options.codeBlockRenderer, inert)
    options = { ...options, codeBlockRenderer: highlights.live }
    const settings = readOptions(options, 'renderDiff')
    oldResolved = { ...oldResolved, settings }
    next = { ...next, settings }
  }
  // Capture the section from each complete render. A profile alone cannot tell
  // which references a renderer discarded, or what note body it returned.
  const target = next
  const canonical = keepTree(target, () => target.resolution.notes.length
    ? captureValues(target.settings, () => renderTreeOutput(target)) : renderTreeOutput(target))
  const old = { ...oldResolved, settings: readOptions(oldOptions(options, highlights), 'renderDiff') }
  const previous = oldNoteView(oldResolved, old)
  const html = withFallbacks(old.resolution, () => withFallbacks(next.resolution, () =>
    resolvedDiff(previous, { ...next, ...relativeNotes(canonical.noteSection) }, canonical.html, options)))
  return displayValues(highlights ? highlights.fill(html) : html)
}

// The blocks are rendered from the same tree later, and a renderer may edit the nodes it receives.
function keepTree<T>(source: ResolvedTree, write: () => T): T {
  if (Object.keys(source.settings.renderers).length === 0) return write()
  const restore = snapshot(source.document)
  try { return write() } finally { restore() }
}

// Compare live views. Only deleted output needs the restricted renderer of C2-H-222.
function oldNoteView(source: ResolvedTree, old: ResolvedTree): DiffView {
  if (!old.resolution.notes.length) return { ...old, ...relativeNotes() }
  const comparison = { ...source, settings: { ...source.settings, strictLosses: false } }
  const live = relativeNotes(keepTree(old, () => captureValues(comparison.settings, () => renderTreeOutput(comparison))).noteSection)
  let deleted: ReturnType<typeof relativeNotes> | undefined
  return { ...old, ...live, deletedNotes: () => deleted ??= relativeNotes(keepTree(old, () => renderTreeOutput(old)).noteSection) }
}

function resolvedDiff(oldResolved: DiffView, next: DiffView, canonical: string, options?: RenderOptions): string {
  // C2-H-219: the blocks are compared in the form the profile writes them (C2-H-165).
  const oldForm = profiledBlocks(oldResolved.document, oldResolved.resolution, oldResolved.settings)
  const nextForm = profiledBlocks(next.document, next.resolution, next.settings)
  try {
    const nextResolved = { ...next, taskLabels: nextForm.taskLabels }
    const oldDoc = { ...oldResolved, taskLabels: oldForm.taskLabels }
    const oldChildren = topBlocks(oldResolved, next.settings.sections)
    const children = topBlocks(next, next.settings.sections)
    const notes = children.some(notesDirective) ? '' : diffNotes(oldResolved, next)
    const blocks = documentSteps(oldChildren, children, oldDoc, nextResolved, options)
    return reconcileLiveAttributes([blocks, notes].filter(Boolean).join('\n'), canonical)
  } finally {
    nextForm.restore()
    oldForm.restore()
  }
}
