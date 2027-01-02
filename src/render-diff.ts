// C2-H-219 to C2-H-222: a readable HTML change view over two resolved trees.
import { type CaptionNode, type DefinitionListNode, type DocumentNode, expandedBlocks, type Inline, type LinkNode,
  type ListItemNode, type ListNode, type Node, type TableNode, type TableRowNode } from './ast.ts'
import { withFallbacks } from './resolve-extension.ts'
import { includedTreesEqual, treeKey, TreeKeys, treesEqual } from './ast-json.ts'
import { render, renderTreeOutput, resolveDiffView, type ResolvedTree } from './api.ts'
import { align, type Matcher, type Step } from './diff-align.ts'
import { tokens } from './diff-tokens.ts'
import { isIncludeParagraph } from './html-block-core.ts'
import { captureValues, displayValues } from './html-diff-values.ts'
import { comparableCode, DiffHighlights } from './html-highlights.ts'
import { addIncludedBlocks, definitionRuns, notesDirective, relativeNotes, sameNoteHtml, UNWRITTEN } from './render-diff-notes.ts'
import { onlyComments } from './comment-lines.ts'
import { readOptions, type RenderOptions } from './options.ts'
import { closeSections, containsNestedType, headingSection, indentBody, indentHtml, inside, NestedBodies, quoteLevel,
  recursiveBlock, replaceItemText, replaceQuoteBody, replaceTextElement, taskCheckbox, withInside } from './render-diff-layout.ts'
import { inert, safeRenderer } from './render-diff-inert.ts'
import { atMargin, fragment, hasRenderers, insideContainer, isOwnHtml, keepNode, levelOf, placedFragment,
  type PlacedTree, shell, tableFragment } from './render-diff-place.ts'
import { shownRaw } from './html-inline.ts'
import { carried, carriedHtml, type InlineHtml, type InlineTree, LinkNoteMarks } from './render-diff-link.ts'
import { blockMarker, hasMarks, markedCell, markInline, replacedBlock } from './render-diff-marks.ts'
import { type GroupHtml, groupHtml, isRow, markedRow, type RowHtml, tableCaption, type TableHtml, tableHtml,
  writtenCells } from './render-diff-tables.ts'
import { admitsType } from './profile.ts'
import { PROFILES } from './render-tables.ts'
import { type NestedWriter, writeNested } from './nested-writer.ts'
import { reconcileLiveAttributes } from './render-diff-live.ts'
import { carryNodeMarks } from './snippet-marks.ts'
import { inlineSteps, profiledView } from './render-diff-profile.ts'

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
    typeof b === 'object' && b !== null && 'type' in b) return treeKeys.key(a as Node) === treeKeys.key(b as Node)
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

/** C2-H-220: the blocks of an expanded include are compared in its place. */
function blockKeys(): TreeKeys {
  return new TreeKeys(undefined, true)
}

/** The keys of the diff under way, whose trees stay as they are while it compares them. */
let treeKeys = blockKeys()

function withTreeKeys<T>(run: () => T): T {
  const outer = treeKeys
  treeKeys = blockKeys()
  try { return run() } finally { treeKeys = outer }
}

const NODES: Matcher<Node> = {
  same: equal, key: (node) => treeKeys.key(node), canPair: compatible, pairKey: (node) => treeKey(pairShape(node)),
}
const TOKENS: Matcher<string> = { same: (a, b) => a === b, key: (token) => token, canPair: () => false }

function oldOptions(options: RenderOptions | undefined, highlights?: DiffHighlights): RenderOptions {
  const renderers = Object.fromEntries(Object.entries(options?.renderers ?? {}).map(([name, renderer]) =>
    [name, safeRenderer(renderer)]))
  const codeBlockRenderer = highlights?.deleted ?? null
  return { ...options, rawHtml: false, codeBlockRenderer, renderers, roundtrip: false, sourceLines: false }
}

/** The old tree as `next` writes it. Another place alone is no change of a block, so it stands at that of `next`. */
function liveOld(document: PlacedTree, next: PlacedTree, options: RenderOptions | undefined): PlacedTree {
  const settings = readOptions(options, 'renderDiff')
  // A loss at a place where the old document never writes the block is no loss of the diff.
  if (levelOf(document) !== levelOf(next)) settings.strictLosses = false
  return { ...document, base: next.base ?? 0, settings }
}

function sameRendered(before: string, after: string): boolean {
  return comparableCode(inert(before)) === comparableCode(inert(after))
}

type DiffView = PlacedTree & {
  noteSection: string
  noteBody: string
  deletedNotes?: () => ReturnType<typeof relativeNotes>
}

function diffNotes(old: DiffView, next: DiffView): string {
  if (sameNoteHtml(old.noteSection, next.noteSection)) return next.noteSection
  return replacedBlock(inert(old.deletedNotes?.().noteSection ?? ''), next.noteSection)
}

function inlineFragment(document: InlineTree, node: Inline, options: RenderOptions | undefined, deleted = false): string {
  return inlineHtml(document, node, options, deleted).html
}

function inlineHtml(document: InlineTree, node: Inline, options: RenderOptions | undefined, deleted = false): InlineHtml {
  const wrapper = { type: 'paragraph', children: [carried(document, node)] } as Node
  const html = inside(ownParagraph(fragment(document, wrapper, options, deleted)))
  return document.link === undefined || node.type === 'text' ? { html, notes: '' } : carriedHtml(html)
}

/** Without the blocks of a long description, which stand behind the paragraph (C2-H-080). */
function ownParagraph(html: string): string {
  const end = html.indexOf('</p>\n')
  return end < 0 ? html : html.slice(0, end + '</p>'.length)
}

function markedFragment(kind: 'old' | 'new', document: InlineTree, node: Inline, options: RenderOptions | undefined): string {
  const { html, notes } = inlineHtml(document, node, options, kind === 'old')
  document.link?.notes.add(kind, notes)
  return markInline(kind, html)
}

function textDiff(old: string, next: string, oldDoc: InlineTree, nextDoc: InlineTree,
  options: RenderOptions | undefined): string {
  let out = ''
  let [removed, added, kept] = ['', '', '']
  const write = (document: InlineTree, value: string, deleted = false): string =>
    value === '' ? '' : inlineFragment(document, { type: 'text', value }, options, deleted)
  const flush = (): void => {
    out += markInline('old', write(oldDoc, removed, true)) + markInline('new', write(nextDoc, added))
    removed = ''; added = ''
  }
  for (const step of align(tokens(old), tokens(next), TOKENS)) {
    if (step.kind === 'same') {
      flush()
      kept += step.next ?? ''
      continue
    }
    out += write(nextDoc, kept)
    kept = ''
    if (step.kind === 'old') removed += step.old ?? ''
    else added += step.next ?? ''
  }
  flush()
  return out + write(nextDoc, kept)
}

function replacedInline(a: Inline, b: Inline, oldDoc: InlineTree, nextDoc: InlineTree, options: RenderOptions | undefined): string {
  return markedFragment('old', oldDoc, a, options) + markedFragment('new', nextDoc, b, options)
}

/** The marks whose element does not depend on their content. */
const PLAIN_MARKS = new Set(['emphasis', 'strong', 'strike', 'underline', 'subscript', 'superscript', 'highlight', 'insert', 'delete',
  'small_caps', 'span'])

/** `node` for its element alone: content that is replaced anyway is not rendered at every level of a deep nesting. */
function emptied(node: Inline): Inline {
  if (!PLAIN_MARKS.has(node.type) && (node.type !== 'inline_extension' || node.name.includes('.'))) return node
  const copy = { ...node, children: [] } as Inline
  carryNodeMarks([node], [copy])
  return copy
}

/** Two inline lists to compare, each in its place. */
interface InlinePair { old: readonly Inline[], next: readonly Inline[], oldDoc: InlineTree, nextDoc: InlineTree }

function* pairedInline(a: Inline, b: Inline, oldDoc: InlineTree, nextDoc: InlineTree,
  options: RenderOptions | undefined): NestedWriter<InlinePair> {
  if (a.type === 'text' && b.type === 'text') return textDiff(a.value, b.value, oldDoc, nextDoc, options)
  // Its body stands in the endnotes; its place writes a note mark alone.
  if (a.type === 'inline_footnote' && b.type === 'inline_footnote') return sameInline(a, b, oldDoc, nextDoc, options)
  if (otherInlineSlotsDiffer(a, b) || !('children' in a && 'children' in b)) {
    return replacedInline(a, b, oldDoc, nextDoc, options)
  }
  if (a.type === 'link' && b.type === 'link') return yield* pairedLink(a, b, oldDoc, nextDoc, options)
  return withInside(inlineFragment(nextDoc, emptied(b), options),
    yield { old: a.children as Inline[], next: b.children as Inline[], oldDoc, nextDoc })
}

/** C2-H-081, C2-H-088: link text holds no anchor, neither that of a link nor that of a note. */
function* pairedLink(a: LinkNode, b: LinkNode, oldDoc: InlineTree, nextDoc: InlineTree,
  options: RenderOptions | undefined): NestedWriter<InlinePair> {
  const { link: outer, ...place } = nextDoc
  const html = inlineFragment(place, b, options)
  const anchor = html.startsWith('<a ')
  if (outer !== undefined || !anchor) {
    const inner = b.children.map((child) => inlineFragment(nextDoc, child, options)).join('')
    const whole = inlineFragment(nextDoc, b, options)
    const spanned = whole.startsWith('<span ') && whole.slice(whole.indexOf('>') + 1) === `${inner}</span>`
    if (!anchor && whole !== inner && !spanned) return replacedInline(a, b, oldDoc, nextDoc, options)
    const text = yield { old: a.children, next: b.children, oldDoc, nextDoc }
    // C2-H-215: a snippet use writes a span around its text, or around the source of a reference that stays unresolved.
    return spanned ? withInside(whole, text) : text
  }
  const notes = new LinkNoteMarks()
  const text = yield { old: a.children, next: b.children, oldDoc: { ...oldDoc, link: { node: a, notes } },
    nextDoc: { ...nextDoc, link: { node: b, notes } } }
  return `${html.slice(0, html.indexOf('>') + 1)}${text}</a>${notes.html(markInline)}`
}

function inlineStep(step: Step<Inline>, oldDoc: InlineTree, nextDoc: InlineTree,
  options: RenderOptions | undefined): string | NestedWriter<InlinePair> {
  const a = step.old
  const b = step.next
  if (step.kind === 'old' && a) return markedFragment('old', oldDoc, a, options)
  if (step.kind === 'new' && b) return markedFragment('new', nextDoc, b, options)
  if (step.kind === 'same' && a && b) return sameInline(a, b, oldDoc, nextDoc, options)
  return a && b ? pairedInline(a, b, oldDoc, nextDoc, options) : ''
}

function sameInline(a: Inline, b: Inline, oldDoc: InlineTree, nextDoc: InlineTree, options: RenderOptions | undefined): string {
  const before = inlineHtml(liveOld(oldDoc, nextDoc, options), a, options)
  const after = inlineHtml(nextDoc, b, options)
  const sameHtml = sameRendered(before.html, after.html)
  const sameNotes = sameRendered(before.notes, after.notes)
  if (sameNotes) nextDoc.link?.notes.add('same', after.notes)
  if (sameHtml && sameNotes) return after.html
  const removed = inlineHtml(oldDoc, a, options, true)
  if (!sameNotes) {
    nextDoc.link?.notes.add('old', removed.notes)
    nextDoc.link?.notes.add('new', after.notes)
  }
  return sameHtml ? after.html : markInline('old', removed.html) + markInline('new', after.html)
}

function otherInlineSlotsDiffer(a: Inline, b: Inline): boolean {
  const slots = ['fallback', 'title', 'short', 'prefix', 'suffix'] as const
  const left = a as unknown as Record<string, unknown>
  const right = b as unknown as Record<string, unknown>
  return slots.some((slot) => !equal(left[slot], right[slot]))
}

function inlineDiff(old: readonly Inline[], next: readonly Inline[], oldDoc: InlineTree, nextDoc: InlineTree,
  options: RenderOptions | undefined): string {
  return writeNested<InlinePair>({ old, next, oldDoc, nextDoc }, (pair) => writeInlinePair(pair, options))
}

function* writeInlinePair({ old, next, oldDoc, nextDoc }: InlinePair, options: RenderOptions | undefined): NestedWriter<InlinePair> {
  let out = ''
  for (const step of inlineSteps(old, next, NODES, nextDoc.settings)) {
    const written = inlineStep(step, oldDoc, nextDoc, options)
    out += typeof written === 'string' ? written : yield* written
  }
  return out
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
  return first?.type === 'cell_paragraph' || (first?.type === 'paragraph' && first.caption === undefined) ? first.children : null
}

function cellStep(step: Step<Node>, oldHtml: string, nextHtml: string, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  if (step.kind === 'old') return markedCell(oldHtml, 'old')
  if (step.kind === 'new') return markedCell(nextHtml, 'new')
  if (step.kind === 'same' && sameRendered(oldHtml, nextHtml)) return nextHtml
  const a = cellInlines(step.old)
  const b = cellInlines(step.next)
  if (a === null || b === null) {
    // C2-H-220: the cell stays one cell, and its marks stand inside it.
    const removed = inside(markedCell(oldHtml, 'old'))
    return withInside(nextHtml, removed + inside(markedCell(nextHtml, 'new')))
  }
  const text = inlineDiff(a, b, oldDoc, nextDoc, options)
  const content = inside(nextHtml)
  // C2-H-200: a paragraph of a supplied tree keeps its own element in the cell.
  const keepsParagraph = step.next?.type === 'table_cell' && step.next.children[0]?.type === 'paragraph' && /^<p[\s>]/.test(content)
  return withInside(nextHtml, keepsParagraph ? withInside(content, text) : text)
}

/** C2-H-220: the new row with the cells of both rows, also where a span covers all of the new one. */
function pairedRow(old: TableRowNode, next: TableRowNode, before: RowHtml, after: RowHtml, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  let oi = 0
  let ni = 0
  let cells = ''
  for (const step of align<Node>(writtenCells(old), writtenCells(next), NODES)) {
    const oldHtml = step.old === undefined ? '' : before.cells[oi++]!
    const nextHtml = step.next === undefined ? '' : after.cells[ni++]!
    cells += cellStep(step, oldHtml, nextHtml, oldDoc, nextDoc, options)
  }
  return `${after.open}${cells}</tr>`
}

function unchangedRow(before: RowHtml, live: RowHtml | undefined, after: RowHtml): boolean {
  return sameRendered(before.html, after.html) || (live !== undefined && sameRendered(live.html, after.html))
}

/** Gives the HTML of each row of `group` in turn, and nothing for a comment. */
function rowsOf(group: GroupHtml | undefined): (node: Node | undefined) => RowHtml | undefined {
  let at = 0
  return (node) => isRow(node) ? group?.rows[at++] : undefined
}

/** The rows of two groups, `live` with the old ones as the new document writes them. */
function groupRows(before: GroupHtml | undefined, after: GroupHtml | undefined, live: GroupHtml | undefined,
  oldDoc: ResolvedTree, nextDoc: ResolvedTree, options: RenderOptions | undefined): string[] {
  const rows: string[] = []
  const [olds, lives, nexts] = [rowsOf(before), rowsOf(live), rowsOf(after)]
  for (const { kind, old, next } of align<Node>(before?.node.children ?? [], after?.node.children ?? [], NODES)) {
    const [left, liveRow, right] = [olds(old), lives(old), nexts(next)]
    if (isRow(old) && isRow(next) && left && right) {
      rows.push(kind === 'same' && unchangedRow(left, liveRow, right) ? right.html
        : pairedRow(old, next, left, right, oldDoc, nextDoc, options))
    } else if (left) rows.push(markedRow(left, 'old'))
    else if (right) rows.push(markedRow(right, 'new'))
  }
  return rows
}

/** A table has one head and one foot, which correspond. Its bodies are aligned as the children of any block. */
function groupSteps(before: TableHtml, after: TableHtml): Step<Node>[] {
  const nodes = ({ groups }: TableHtml, type: Node['type']): Node[] => groups.map(({ node }) => node).filter((node) => node.type === type)
  const only = (type: Node['type']): Step<Node>[] => {
    const [old, next] = [nodes(before, type)[0], nodes(after, type)[0]]
    return [{ kind: 'pair', ...(old && { old }), ...(next && { next }) }]
  }
  return [...only('table_head'), ...align(nodes(before, 'table_body'), nodes(after, 'table_body'), NODES), ...only('table_foot')]
}

function tableDiff(old: TableNode, next: TableNode, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const html = tableFragment(nextDoc, next)
  const oldHtml = fragment(oldDoc, old, options, true)
  const [before, after] = [tableHtml(old, oldHtml), tableHtml(next, html)]
  const liveHtml = tableFragment(liveOld(oldDoc, nextDoc, options), old)
  if (before === null || after === null) {
    const isSame = sameRendered(oldHtml, html) || sameRendered(liveHtml, html)
    return isSame ? shownRaw(html) : replacedBlock(oldHtml, shownRaw(html))
  }
  const live = tableHtml(old, liveHtml)
  let groups = ''
  let oi = 0
  let ni = 0
  for (const step of groupSteps(before, after)) {
    const liveGroup = live?.groups[oi]
    const left = step.old && before.groups[oi++]
    const right = step.next && after.groups[ni++]
    const shown = right ?? left
    if (shown !== undefined) groups += groupHtml(shown, groupRows(left, right, liveGroup, oldDoc, nextDoc, options))
  }
  return captionSlotDiff(shownRaw(after.start + groups + after.end), old, next, oldDoc, nextDoc, options)
}

function captionOf(node: Node): CaptionNode | undefined {
  return 'caption' in node ? node.caption : undefined
}

/** The written blocks of a caption. An expanded include is one block here, as in `captionLine`. */
function captionBlocks(caption: CaptionNode): Node[] {
  return caption.children.filter((block) => !isSilentBlock(block))
}

function captionInlines(caption: CaptionNode): Inline[] | null {
  const blocks = captionBlocks(caption)
  const child = blocks.length === 1 ? blocks[0] : undefined
  return child?.type === 'paragraph' && child.caption === undefined ? child.children : null
}

/**
 * The content of the caption of `node` in its HTML: that of a table stands before its cells, any other last in its figure,
 * on a line of its own. A figure or raw HTML in it stands deeper or within a line.
 */
function ownCaption(node: Node, html: string): { at: number, text: string } | null {
  if (node.type === 'table') return tableCaption(html)
  const open = html.lastIndexOf('\n  <figcaption')
  const at = open < 0 ? 0 : html.indexOf('>', open) + 1
  const end = at === 0 ? -1 : html.lastIndexOf('</figcaption>')
  return end < at ? null : { at, text: html.slice(at, end) }
}

function captionSlotDiff(html: string, old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const a = captionOf(old)
  const b = captionOf(next)
  if (a === undefined || b === undefined) return html
  const found = ownCaption(next, html)
  if (found === null) return html
  const liveOldHtml = fragment(liveOld(oldDoc, nextDoc, options), old, options)
  const liveOldCaption = ownCaption(old, liveOldHtml)
  if (equal(a, b) && liveOldCaption !== null && sameRendered(liveOldCaption.text, found.text)) return html
  const oldHtml = fragment(oldDoc, old, options, true)
  const oldFound = ownCaption(old, oldHtml)
  const oldText = captionInlines(a)
  const nextText = captionInlines(b)
  const written = [a, b].map((caption) => ({ ...a, children: captionBlocks(caption) }))
  if (equal(written[0], written[1]) && sameRendered(liveOldCaption?.text ?? '', found.text)) return html
  const content = oldText !== null && nextText !== null
    ? inlineDiff(oldText, nextText, oldDoc, nextDoc, options)
    : markInline('old', oldFound?.text ?? '') + markInline('new', found.text)
  return html.slice(0, found.at) + content + html.slice(found.at + found.text.length)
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

/**
 * The marked text of two containers that hold one paragraph each, or null where those are compared as blocks: a caption
 * stands outside the text, and so do changed attributes, which no mark in the text would show.
 */
function loneText(before: readonly Node[], after: readonly Node[], oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string | null {
  const [a, b] = [expandedBlocks(before), expandedBlocks(after)]
  const [old, next] = [a[0], b[0]]
  if (a.length !== 1 || b.length !== 1 || old?.type !== 'paragraph' || next?.type !== 'paragraph') return null
  if (old.caption !== undefined || next.caption !== undefined) return null
  // An image or equation alone writes no element that would hold the attributes.
  if ((old.role ?? next.role) !== undefined && (old.attrs ?? next.attrs) !== undefined) return null
  const text = inlineDiff(old.children, next.children, oldDoc, nextDoc, options)
  return equal([old.attrs, old.lang], [next.attrs, next.lang]) || hasMarks(text) ? text : null
}

function definitionText(a: DefinitionListNode['children'][number], b: DefinitionListNode['children'][number],
  oldDoc: ResolvedTree, nextDoc: ResolvedTree, options: RenderOptions | undefined): string | null {
  if (a.type === 'definition_term' && b.type === 'definition_term') {
    return inlineDiff(a.children, b.children, oldDoc, nextDoc, options)
  }
  return a.type === 'definition_description' && b.type === 'definition_description'
    ? loneText(writtenBlocks(a.children), writtenBlocks(b.children), oldDoc, nextDoc, options) : null
}

function pairedDefinition(a: DefinitionListNode['children'][number], b: DefinitionListNode['children'][number],
  oldHtml: string, nextHtml: string, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string[] {
  const text = /<p[\s>]/.test(nextHtml) ? null : definitionText(a, b, oldDoc, nextDoc, options)
  if (text !== null) return [withInside(nextHtml, text)]
  if (a.type === 'definition_description' && b.type === 'definition_description') {
    return [nestedBlocksDiff(writtenBlocks(a.children), writtenBlocks(b.children), false, nextHtml, oldDoc, nextDoc, options)]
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
  if ((step.kind === 'same' || isProfiled(nextDoc)) && a && b) {
    const before = definitionElement(old, a, liveOld(oldDoc, nextDoc, options), options)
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

function listItemHtml(list: Node, item: Node, document: ResolvedTree, options: RenderOptions | undefined,
  deleted = false): string {
  if (list.type !== 'list' || item.type !== 'list_item') return ''
  const html = fragment(document, { ...list, children: [item] }, options, deleted)
  const start = html.indexOf('<li')
  const end = html.lastIndexOf('</li>') + 5
  // The item is kept relative to its own `<li>` column; `listDiff` places it.
  return start < 0 || end < 5 ? '' : indentHtml(html.slice(start, end), -1)
}

/** The blocks of an item or description stand two levels below their list. */
const ITEM_LEVELS = 2

/** A block that render can write on the opening line of an item: C2-H-133 writes an unexpanded include as a paragraph. */
function isLead(node: Node | undefined): node is Node {
  return node?.type === 'paragraph' || isIncludeParagraph(node)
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
  if (lead.old?.type === lead.next.type) {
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
  nextDoc: PlacedTree, options: RenderOptions | undefined): string {
  const open = /^<(li|dd)\b[^>]*>/.exec(nextHtml)
  if (open === null) return nextHtml
  const control = taskCheckbox(nextHtml, open[0].length, task)
  const lead = nextHtml.slice(open[0].length + (control?.length ?? 0)).replace(/^ /, '')
  const onLine = isLead(b[0]) && lead !== '' && !lead.startsWith('\n')
  const oldInner = insideContainer(oldDoc, ITEM_LEVELS)
  const nextInner = insideContainer(nextDoc, ITEM_LEVELS)
  let { first, rest } = onLine ? liftedLead(a, b, /^<p[\s>]/.test(lead), oldInner, nextInner, options)
    : { first: '', rest: blockSteps(a, b, oldInner, nextInner, options) }
  if (control !== undefined) {
    if (first !== '' || !/^<p[\s>]/.test(rest)) first = `${control} ${first}`
    else rest = rest.replace(/^(<p\b[^>]*>)/, `$1${control} `)
  }
  return `${open[0]}${first}${rest === '' ? '' : `\n${indentBody(nextDoc.bodies, rest, 1)}\n`}</${open[1]}>`
}

/** A whole inserted or deleted item or description, marked block by block in render's layout (carve#7966). */
function markedBlocks(kind: 'old' | 'new', blocks: readonly Node[], task: boolean, html: string,
  document: ResolvedTree, options: RenderOptions | undefined): string {
  const open = /^<(li|dd)\b[^>]*>/.exec(html)
  if (open === null) return withInside(html, markInline(kind, inside(html)))
  const control = taskCheckbox(html, open[0].length, task)
  const lead = html.slice(open[0].length + (control?.length ?? 0)).replace(/^ /, '')
  const inner = insideContainer(document, ITEM_LEVELS)
  const deleted = kind === 'old'
  const children = writtenBlocks(blocks)
  const found = isLead(children[0]) && lead !== '' && !lead.startsWith('\n')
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

/** C2-H-019: a comment or a definition writes nothing, and nor does a paragraph that holds only comments. */
function isSilentBlock(block: Node): boolean {
  return block.type === 'comment' || UNWRITTEN.includes(block.type) ||
    (block.type === 'paragraph' && block.caption === undefined && onlyComments(block.children))
}

/** The blocks of an item or description that render can write: its layout starts at the first of them. */
function writtenBlocks(given: readonly Node[]): readonly Node[] {
  const blocks = expandedBlocks(given)
  return blocks.some(isSilentBlock) ? blocks.filter((block) => !isSilentBlock(block)) : blocks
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
  if ((step.kind === 'same' || isProfiled(nextDoc)) && a && b) {
    const before = listItemHtml(old, a, liveOld(oldDoc, nextDoc, options), options)
    const after = listItemHtml(next, b, nextDoc, options)
    if (sameRendered(before, after)) return [after]
  }
  if (!a || !b) return []
  const html = listItemHtml(next, shell(nextDoc, b), nextDoc, options)
  const task = b.task !== undefined
  const [before, after] = [writtenBlocks(a.children), writtenBlocks(b.children)]
  const text = loneText(before, after, oldDoc, nextDoc, options)
  return [text === null ? nestedBlocksDiff(before, after, task, html, oldDoc, nextDoc, options)
    : replaceItemText(html, text, task)]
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
  const html = fragment(nextDoc, next.type === 'list' ? shell(nextDoc, next) : next, options)
  const first = html.indexOf('<li')
  const head = first < 0 ? -1 : html.lastIndexOf('\n', first) + 1
  const tail = html.lastIndexOf('</li>') + 5
  if (head < 0 || tail < 5) return html
  const items = listItemsHtml(old, next, oldDoc, nextDoc, options)
  return html.slice(0, head) + items.map((item) => indentHtml(item, 1)).join('\n') + html.slice(tail)
}

function quoteDiff(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: PlacedTree,
  options: RenderOptions | undefined): string {
  const html = fragment(nextDoc, next.type === 'block_quote' ? shell(nextDoc, next) : next, options)
  if (old.type !== 'block_quote' || next.type !== 'block_quote') return html
  const text = /^<blockquote\b[^>]*><p\b/.test(html)
    ? loneText(old.children, next.children, oldDoc, nextDoc, options) : null
  if (text !== null) return replaceTextElement(html, text)
  const level = quoteLevel(html)
  return replaceQuoteBody(html, blockSteps(old.children, next.children, insideContainer(oldDoc, level + 1),
    insideContainer(nextDoc, level + 1), options), level, nextDoc.bodies)
}

/** Renderers read the depth and raw HTML keeps its columns, so an unchanged block is written inside its sections. */
function sameBlock(old: Node, next: Node, oldDoc: PlacedTree, nextDoc: PlacedTree, options: RenderOptions | undefined): string {
  const depth = nextDoc.depth ?? 0
  const shared = nextDoc.settings.rawHtml || hasRenderers(nextDoc) ? depth : 0
  const before = placedFragment(liveOld(oldDoc, nextDoc, options), old, shared)
  const after = placedFragment(nextDoc, next, shared)
  return sameRendered(before, after) ? indentHtml(after, depth - shared) : changedBlock(old, next, oldDoc, nextDoc, options)
}

/** Includes nest deeper than the stack is sure to hold: a pair this many levels down is replaced whole. */
const DEEPEST_PAIR = 400

/** A block marked inside is put together from its parts, which stand at its margin. */
function changedBlock(old: Node, next: Node, oldDoc: PlacedTree, nextDoc: PlacedTree, options: RenderOptions | undefined): string {
  const depth = nextDoc.depth ?? 0
  if (recursiveBlock(next.type) && levelOf(nextDoc) < DEEPEST_PAIR) {
    return indentHtml(pairedBlock(old, next, atMargin(oldDoc), atMargin(nextDoc), options), depth)
  }
  return [markedBlock('old', old, oldDoc, depth), markedBlock('new', next, nextDoc, depth)].filter(Boolean).join('\n')
}

/** C2-H-219: a pair that the profile writes the same is no change, whatever differs in the nodes. */
function isProfiled(document: ResolvedTree): boolean {
  return document.settings.profile !== 'full'
}

function renderBlockStep({ kind, old, next }: Step<Node>, oldDoc: PlacedTree, nextDoc: PlacedTree,
  options: RenderOptions | undefined): string {
  if (kind === 'old' && old) return markedBlock('old', old, oldDoc, nextDoc.depth ?? 0)
  if (kind === 'new' && next) return markedBlock('new', next, nextDoc, nextDoc.depth ?? 0)
  if (!old || !next) return ''
  return (kind === 'same' || isProfiled(nextDoc) ? sameBlock : changedBlock)(old, next, oldDoc, nextDoc, options)
}

function blockSteps(old: readonly Node[], next: readonly Node[], oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  return align(expandedBlocks(old), expandedBlocks(next), NODES)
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
    return blockSteps(oldHost.children, step.next.children, insideContainer(oldDoc, 0), insideContainer(nextDoc, 0), options)
  }
  return replacedBlock(inert(oldDoc.deletedNotes?.().noteBody ?? ''), after)
}

function documentSteps(old: readonly Node[], next: readonly Node[], oldDoc: DiffView, nextDoc: DiffView,
  options: RenderOptions | undefined): string {
  const aligned = align(old, next, NODES)
  const steps = nextDoc.settings.roundtrip ? definitionRuns(aligned, nextDoc.included) : aligned
  const noteHost = oldDoc.noteSection || nextDoc.noteSection
    ? next.find(notesDirective) : undefined
  const oldHost = oldDoc.noteSection ? old.find(notesDirective) : undefined
  const atNoteHost = (step: Step<Node>, oldBase: number, base: number): string => {
    const notes = diffNotes(oldDoc, nextDoc)
    const [oldPlace, place] = [{ ...oldDoc, base: oldBase }, { ...nextDoc, base }]
    if (!nextDoc.noteSection) return [notes, renderBlockStep(step, oldPlace, place, options)].filter(Boolean).join('\n')
    const body = placementBody(step, oldHost, oldPlace, place, options)
    return [body, notes].filter(Boolean).join('\n')
  }
  const writeStep = (step: Step<Node>, oldDepth: number, depth: number): string => {
    if (noteHost && step.next === noteHost) return indentHtml(atNoteHost(step, oldDepth, depth), depth)
    if (oldHost && step.old === oldHost && !step.next) {
      return indentHtml(blockMarker('old', inert(oldDoc.deletedNotes?.().noteBody ?? '')), depth)
    }
    if (step.next?.type === 'document' && step.kind === 'same') return placedFragment(nextDoc, step.next, depth)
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

type TextBlock = Extract<Node, { type: 'paragraph' | 'heading' | 'cell_paragraph' }>

function isTextBlock(node: Node): node is TextBlock {
  return node.type === 'paragraph' || node.type === 'heading' || node.type === 'cell_paragraph'
}

function pairedText(old: TextBlock, next: TextBlock, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const html = fragment(nextDoc, next, options)
  // C2-H-019: a paragraph that writes nothing has no element for the marks.
  if (html === '' || ((html.startsWith('<figure') || html.startsWith('<img')) && !equal(old.children, next.children))) {
    return replacedBlock(fragment(oldDoc, old, options, true), html)
  }
  const body = html.startsWith('<figure') ? html : replaceTextElement(html,
    inlineDiff(old.children, next.children, oldDoc, nextDoc, options))
  return captionSlotDiff(body, old, next, oldDoc, nextDoc, options)
}

function pairedBlock(old: Node, next: Node, oldDoc: ResolvedTree, nextDoc: ResolvedTree,
  options: RenderOptions | undefined): string {
  const nested = nestedBlockChange(old, next, oldDoc, nextDoc, options)
  if (nested !== null) return nested
  if (old.type === 'table' && next.type === 'table') return tableDiff(old, next, oldDoc, nextDoc, options)
  if (next.type === 'list') return listDiff(old, next, oldDoc, nextDoc, options)
  if (next.type === 'definition_list') return definitionDiff(old, next, oldDoc, nextDoc, options)
  if (next.type === 'block_quote') return captionSlotDiff(quoteDiff(old, next, oldDoc, nextDoc, options),
    old, next, oldDoc, nextDoc, options)
  if (isTextBlock(old) && isTextBlock(next)) return pairedText(old, next, oldDoc, nextDoc, options)
  return replacedBlock(fragment(oldDoc, old, options, true), fragment(nextDoc, next, options))
}

/** C2-N-077: a profile that does not admit an include writes its directive and not its blocks. */
function comparesIncluded({ settings }: ResolvedTree): boolean {
  const rule = PROFILES.get(settings.profile)
  return rule === undefined || admitsType(rule, 'include', true)
}

/** Write the change from two trees as an HTML fragment under ordinary render options. */
export function renderDiff(before: DocumentNode, after: DocumentNode, options?: RenderOptions): string {
  let oldResolved = resolveDiffView(before, options)
  let next = resolveDiffView(after, options)
  const equalTrees = comparesIncluded(next) ? includedTreesEqual : treesEqual
  if (equalTrees(oldResolved.document, next.document)) return render(after, options)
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
  const canonical = keepNode(target, target.document, () => target.resolution.notes.length
    ? captureValues(target.settings, () => renderTreeOutput(target)) : renderTreeOutput(target))
  const old = { ...oldResolved, settings: readOptions(oldOptions(options, highlights), 'renderDiff') }
  const previous = oldNoteView(oldResolved, old)
  const html = withFallbacks(old.resolution, () => withFallbacks(next.resolution, () =>
    resolvedDiff(previous, { ...next, ...relativeNotes(canonical.noteSection) }, canonical.html, options)))
  return displayValues(highlights ? highlights.fill(html) : html)
}

// Compare live views. Only deleted output needs the restricted renderer of C2-H-222.
function oldNoteView(source: ResolvedTree, old: ResolvedTree): DiffView {
  if (!old.resolution.notes.length) return { ...old, ...relativeNotes() }
  const comparison = { ...source, settings: { ...source.settings, strictLosses: false } }
  const output = keepNode(old, old.document, () => captureValues(comparison.settings, () => renderTreeOutput(comparison)))
  const live = relativeNotes(output.noteSection)
  let deleted: ReturnType<typeof relativeNotes> | undefined
  return { ...old, ...live, deletedNotes: () =>
    deleted ??= relativeNotes(keepNode(old, old.document, () => renderTreeOutput(old)).noteSection) }
}

function resolvedDiff(oldResolved: DiffView, next: DiffView, canonical: string, options?: RenderOptions): string {
  // C2-H-219: the trees are compared in the form the profile writes them (C2-H-165).
  const carriers = next.settings.roundtrip
  const oldForm = profiledView(oldResolved, carriers)
  const nextForm = profiledView(next, carriers)
  try {
    const included = new Set<Node>()
    for (const { document } of [oldResolved, next]) addIncludedBlocks(document, included)
    const oldDoc = { ...oldResolved, ...oldForm.view, included }
    const bodies = isOwnHtml(oldDoc) && isOwnHtml({ ...next, ...nextForm.view }) ? new NestedBodies() : undefined
    const nextResolved = { ...next, ...nextForm.view, bodies, included }
    const oldChildren = expandedBlocks(oldResolved.document.children)
    const children = expandedBlocks(next.document.children)
    const notes = children.some(notesDirective) ? '' : diffNotes(oldResolved, next)
    const blocks = withTreeKeys(() => documentSteps(oldChildren, children, oldDoc, nextResolved, options))
    return reconcileLiveAttributes([bodies?.fill(blocks) ?? blocks, notes].filter(Boolean).join('\n'), canonical)
  } finally {
    nextForm.restore()
    oldForm.restore()
  }
}
