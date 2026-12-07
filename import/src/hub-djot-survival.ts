// Djot through the hub: which blocks and inlines of the djot.js tree survive the render, their source offsets and
// the positions of notes.
import { type Image, type Pos } from '@markup-carve/djot-importer'
import { isUrlAllowed } from '../../src/html-attributes.ts'
import { type ImportDiagnostic } from './kit.ts'
import { CARRIERS, droppedAttribute } from './html-dom.ts'
import { type DjotBlockStart } from './djot-upstream.ts'
import { unresolvedMediaRendersText, unresolvedReferences } from './djot-unresolved.ts'
import { reportDjotWhitespaceLosses } from './djot-whitespace-loss.ts'

/** The characters the 0.1 importer percent-encoded in a Djot destination; Carve cannot spell whitespace there (C2-I-067). */
const UNSPELLED_DESTINATION = /[\s"<>`]/gu

function encodeDestination(holder: object): void {
  const destination: unknown = Reflect.get(holder, 'destination')
  if (typeof destination === 'string') {
    Reflect.set(holder, 'destination', destination.replace(UNSPELLED_DESTINATION, encodeURIComponent))
  }
}

function encodeReferenceDestinations(references: unknown): void {
  if (references === null || typeof references !== 'object') return
  for (const reference of Object.values(references as Record<string, unknown>)) {
    if (reference !== null && typeof reference === 'object') encodeDestination(reference)
  }
}

/** Percent-encode every link and image destination, inline or from a reference definition, before djot.js renders it. */
export function encodeDjotDestinations(root: object): void {
  encodeReferenceDestinations(Reflect.get(root, 'references'))
  encodeReferenceDestinations(Reflect.get(root, 'autoReferences'))
  const pending: unknown[] = [root, ...djotFootnotes(root)]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    if ('tag' in node && (node.tag === 'link' || node.tag === 'image')) encodeDestination(node)
    pushDjotChildren(pending, node)
  }
}

/** Match code nodes to their Djot events, and drop generated ids that Carve supplies itself. */
export function djotFootnotes(root: object): unknown[] {
  const footnotes: unknown = Reflect.get(root, 'footnotes')
  return footnotes !== null && typeof footnotes === 'object' ? Object.values(footnotes as Record<string, unknown>) : []
}

/** A single final definition already occupies the renderer's terminal note position. */
export function singleTerminalDjotNote(input: string): boolean {
  const final = /(?:^|\r?\n)\[\^[^\]\r\n]+\]:[^\r\n]*(?:\r?\n)?$/u.exec(input)
  if (final === null) return false
  return !/\[\^[^\]\r\n]+\]:/u.test(input.slice(0, final.index))
}

/** These stay in the tree without content; an element for any other inline container is dropped when it is empty. */
const DJOT_KEPT_EMPTY: ReadonlySet<unknown> = new Set(['footnote_reference', 'verbatim', 'hard_break',
  'double_quoted', 'single_quoted'])
const DJOT_MATH: ReadonlySet<unknown> = new Set(['inline_math', 'display_math'])
const DJOT_MEDIA: ReadonlySet<unknown> = new Set(['link', 'image'])

/** Attributes the HTML importer maps keep an empty span; the classes of a comment make it an empty comment, which is dropped. */
function emptyDjotSpanSurvives(attributes: Record<string, string> = {}): boolean {
  const classes = Object.entries(attributes).find(([name]) => name.toLowerCase() === 'class')?.[1].trim() ?? ''
  if (/^(?:critic-comment|comment-start)(?!\S)/u.test(classes)) return false
  return Object.entries(attributes).some(([original, value]) => {
    const name = original.toLowerCase()
    return name === 'class' ? classes !== '' : !CARRIERS.has(name) && droppedAttribute(name, value) === undefined
  })
}

function djotLinkHasAllowedDestination(node: object): boolean {
  const destination: unknown = Reflect.get(node, 'destination')
  return typeof destination === 'string' && isUrlAllowed(destination)
}

interface DjotSurvival { claimed: WeakSet<object> | undefined, deniedReferences: ReadonlySet<string>,
  unresolved: ReturnType<typeof unresolvedReferences> | undefined }

function djotMediaSurvives(node: object, survival: DjotSurvival): boolean {
  if (djotLinkHasAllowedDestination(node)) return true
  const reference = Reflect.get(node, 'reference') as unknown
  if (typeof reference === 'string' && !survival.deniedReferences.has(reference)) return true
  if (emptyDjotSpanSurvives(Reflect.get(node, 'attributes') as Record<string, string> | undefined)) return true
  const label = Reflect.get(node, 'children') as unknown
  return Array.isArray(label) && label.some(child => djotInlineSurvives(child, false, survival))
}

/** HTML reads comment spans as plain text; an image alt is not text content of the span. */
function djotCommentTextSurvives(node: Image['children'][number], survival: DjotSurvival): boolean {
  if (node.tag === 'image' || node.tag === 'link') {
    if (unresolvedMediaRendersText(survival.unresolved, node)) return true
    if (node.tag === 'image') return false
  }
  if (node.tag === 'symb' || node.tag === 'non_breaking_space' || node.tag === 'soft_break') return true
  if ('text' in node) return node.text !== ''
  if ('children' in node) return node.children.some(child => djotCommentTextSurvives(child, survival))
  return false
}

function djotCommentHardBreaks(node: Image['children'][number]): number {
  if (node.tag === 'image') return 0
  if (node.tag === 'hard_break') return 1
  return 'children' in node ? node.children.reduce((total, child) => total + djotCommentHardBreaks(child), 0) : 0
}

/** A following inline keeps a hard break from being trimmed as the comment's final inline. */
function djotCommentHasNonfinalBreak(children: Image['children']): boolean {
  let breaks = 0
  for (const child of children) {
    if (breaks > 0) return true
    if (child.tag !== 'image' && 'children' in child && djotCommentHasNonfinalBreak(child.children)) return true
    breaks += djotCommentHardBreaks(child)
  }
  return false
}

function djotSpanSurvives(node: object, survival: DjotSurvival): boolean {
  const attributes = Reflect.get(node, 'attributes') as Record<string, string> | undefined
  const classes = djotAttribute(attributes, 'class')
  const children = Reflect.get(node, 'children') as Image['children'] | undefined
  const first = classes?.trim().split(/\s+/u)[0]
  if (first === 'critic-comment' || first === 'comment-start') {
    if (!Array.isArray(children)) return false
    if (children.some(child => djotCommentTextSurvives(child, survival))) return true
    if (first === 'comment-start') return children.some(child => djotCommentHardBreaks(child) > 0)
    return djotCommentHasNonfinalBreak(children)
  }
  if (emptyDjotSpanSurvives(attributes)) return true
  return !Array.isArray(children) || children.some(child => djotInlineSurvives(child, true, survival))
}

function djotInlineSurvives(node: unknown, nested: boolean, survival: DjotSurvival): boolean {
  if (node === null || typeof node !== 'object') return false
  if (survival.claimed?.has(node)) return false
  const tag = Reflect.get(node, 'tag') as unknown
  if (tag === 'span') return djotSpanSurvives(node, survival)
  if (tag === 'soft_break') return nested
  if (DJOT_MEDIA.has(tag)) return djotMediaSurvives(node, survival)
  if (DJOT_KEPT_EMPTY.has(tag)) return true
  const text = Reflect.get(node, 'text') as unknown
  if (tag === 'str') return nested || /[^ \t\r\n]/u.test(String(text ?? ''))
  if (DJOT_MATH.has(tag)) return text !== ''
  const children = Reflect.get(node, 'children') as unknown
  return !Array.isArray(children) || children.some(child => djotInlineSurvives(child, true, survival))
}

function djotAttribute(attributes: Record<string, string> | undefined, name: string): string | undefined {
  return Object.entries(attributes ?? {}).find(([key]) => key.toLowerCase() === name)?.[1]
}

/** The first authored id wins when Djot keeps differently cased attribute keys. */
export function djotId(attributes: Record<string, string> | undefined): string | undefined {
  if (attributes === undefined) return undefined
  for (const key in attributes) {
    if (Object.hasOwn(attributes, key) && key.toLowerCase() === 'id') return attributes[key]
  }
  return undefined
}

function claimDjotCommentEnd(child: unknown, starts: Set<string>, claimed: WeakSet<object>): void {
  if (child === null || typeof child !== 'object' || Reflect.get(child, 'tag') !== 'span') return
  const attributes = Reflect.get(child, 'attributes') as Record<string, string> | undefined
  const id = djotAttribute(attributes, 'data-comment-id') ?? '\0'
  const kind = djotAttribute(attributes, 'class')?.trim().split(/\s+/u)[0]
  if (kind === 'comment-start') starts.add(id)
  else if (kind === 'comment-end' && starts.delete(id)) claimed.add(child as object)
}

function scanDjotCommentBlock(block: object, starts: Set<string>, claimed: WeakSet<object>): void {
  const pending: unknown[] = [block]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    claimDjotCommentEnd(node, starts, claimed)
    const children = Reflect.get(node, 'children') as unknown
    if (Array.isArray(children)) for (let at = children.length - 1; at >= 0; at--) pending.push(children[at])
  }
}

/** Range ends claimed by the HTML reader can be in a later paragraph. */
function claimedDjotCommentEnds(blocks: readonly object[]): WeakSet<object> {
  const starts = new Set<string>()
  const claimed = new WeakSet<object>()
  for (const block of blocks) scanDjotCommentBlock(block, starts, claimed)
  return claimed
}

function deniedDjotReferences(root: object): ReadonlySet<string> {
  const denied = new Set<string>()
  for (const name of ['references', 'autoReferences']) {
    const table = Reflect.get(root, name) as unknown
    if (table === null || typeof table !== 'object') continue
    for (const [key, definition] of Object.entries(table)) {
      if (definition === null || typeof definition !== 'object') continue
      const destination = Reflect.get(definition, 'destination') as unknown
      if (typeof destination === 'string' && !isUrlAllowed(destination)) denied.add(key)
    }
  }
  return denied
}

function djotSurvival(root: object, blocks: readonly object[], ranges: boolean, input: string): DjotSurvival {
  const comments = input.includes('critic-comment') || input.includes('comment-start')
  return { claimed: ranges ? claimedDjotCommentEnds(blocks) : undefined, deniedReferences: deniedDjotReferences(root),
    unresolved: comments && input.includes('][') ? unresolvedReferences(root, input, []) : undefined }
}

/** The HTML importer drops an empty paragraph, but keeps the heading that opens a section, as each top-level one does. */
function djotBlockSurvives(node: object, comments: boolean, survival: DjotSurvival): boolean {
  if (Reflect.get(node, 'tag') !== 'para') return true
  const children = Reflect.get(node, 'children') as unknown
  // The importer keeps a space that starts a line behind a comment (markDjotCommentFollowers).
  return Array.isArray(children) && children.some((child, at) =>
    djotInlineSurvives(child, false, survival) ||
    (comments && (at === 0 || isDjotBreak(children[at - 1])) && djotCommentFollower(child)))
}

function pushDjotSectionChildren(pending: unknown[], node: object): void {
  const inner: unknown = Reflect.get(node, 'children')
  if (Array.isArray(inner)) for (let index = inner.length - 1; index >= 0; index--) pending.push(inner[index])
}

function djotFlowBlocks(root: object, comments: boolean, ranges: boolean, input: string): object[] {
  const blocks = djotTopBlocks(root)
  const survival = djotSurvival(root, blocks, ranges, input)
  return blocks.filter(block => djotBlockSurvives(block, comments, survival))
}

export function djotNotesByLabel(notes: unknown[]): Map<string, object> {
  const byLabel = new Map<string, object>()
  for (const note of notes) {
    if (note !== null && typeof note === 'object') byLabel.set(Reflect.get(note, 'label') as string, note)
  }
  return byLabel
}

function djotStart(node: object): number | undefined {
  return (Reflect.get(node, 'pos') as Pos | undefined)?.start.offset
}

const DJOT_EVENT_TAGS: Readonly<Record<string, readonly string[]>> = {
  '+para': ['para'], '+heading': ['heading'], '+block_quote': ['block_quote'], '+div': ['div'], '+table': ['table'],
  '+list': ['bullet_list', 'ordered_list', 'task_list', 'definition_list'], '+code_block': ['code_block', 'raw_block'],
  'thematic_break': ['thematic_break'],
}
const DJOT_UNPLACED_EVENTS = new Set(['+reference_definition', '+block_attributes'])

function djotTopBlocks(root: object): object[] {
  const pending: unknown[] = []
  pushDjotSectionChildren(pending, root)
  const blocks: object[] = []
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    if (Reflect.get(node, 'tag') === 'section') pushDjotSectionChildren(pending, node)
    else blocks.push(node)
  }
  return blocks
}

interface DjotOffsets { blocks: number[], notes: Map<object, number> }

interface DjotPairing { located: DjotOffsets, blocks: object[], block: number, notes: Map<string, object>, note: number,
  comments: boolean, survival: DjotSurvival }

function pairDjotEvent(state: DjotPairing, event: DjotBlockStart, input: string): boolean {
  const bar = event.annot.indexOf('|')
  const base = bar < 0 ? event.annot : event.annot.slice(0, bar)
  if (base === '+footnote') state.note = event.start
  else if (base === 'note_label') {
    const found = state.notes.get(input.slice(event.start, event.end + 1).trim().replace(/[ \t\r\n]+/gu, ' '))
    if (found === undefined || state.note < 0 || event.depth !== 1) return false
    state.located.notes.set(found, state.note)
  } else if (!DJOT_UNPLACED_EVENTS.has(base)) {
    const node = state.blocks[state.block++]
    if (node === undefined || DJOT_EVENT_TAGS[base]?.includes(Reflect.get(node, 'tag') as string) !== true) return false
    if (djotBlockSurvives(node, state.comments, state.survival)) state.located.blocks.push(event.start)
  }
  return true
}

/** Pairs top-level block events with the tree; any event the table does not place means the positioned parse. */
export function djotEventOffsets(root: object, byLabel: Map<string, object>, starts: readonly DjotBlockStart[], input: string):
  DjotOffsets | undefined {
  const blocks = djotTopBlocks(root)
  const state: DjotPairing = { located: { blocks: [], notes: new Map() }, blocks, block: 0,
    notes: byLabel, note: -1, comments: input.includes('{%'),
    survival: djotSurvival(root, blocks, input.includes('comment-start') && input.includes('comment-end'), input) }
  for (const event of starts) if (!pairDjotEvent(state, event, input)) return undefined
  return state.block === state.blocks.length && state.located.notes.size === state.notes.size ? state.located : undefined
}

/** Detached Djot notes render at the end; record their place among authored top-level blocks. */
export function djotNotePositions(root: object, byLabel: Map<string, object>, comments: boolean, ranges: boolean,
  input: string, located?: DjotOffsets):
  { key: string, before: number, at: number }[] {
  const starts = located?.blocks ?? djotFlowBlocks(root, comments, ranges, input).map(block => djotStart(block) ?? Infinity)
  return [...byLabel.values()].flatMap(note => {
    const at = located !== undefined ? located.notes.get(note) : djotStart(note)
    const key = Reflect.get(note, 'label') as unknown
    if (at === undefined || typeof key !== 'string') return []
    let low = 0
    let high = starts.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (starts[middle]! < at) low = middle + 1
      else high = middle
    }
    return [{ key: djotNoteKey(key), before: low, at }]
  })
}

export function pushDjotChildren(pending: unknown[], node: object, whitespaceLosses?: ImportDiagnostic[]): void {
  const children: unknown = Reflect.get(node, 'children')
  if (Array.isArray(children)) {
    if (whitespaceLosses !== undefined) {
      const parentTag = (node as { tag?: unknown }).tag
      reportDjotWhitespaceLosses(children, whitespaceLosses,
        parentTag === 'para' || parentTag === 'heading' || parentTag === 'caption')
    }
    for (let index = children.length - 1; index >= 0; index--) pending.push(children[index])
  }
  const caption: unknown = Reflect.get(node, 'caption')
  if (caption !== undefined) pending.push(caption)
}

export function isDjotBreak(node: unknown): boolean {
  return node !== null && typeof node === 'object' && 'tag' in node &&
    (node.tag === 'soft_break' || node.tag === 'hard_break')
}

export function djotCommentFollower(node: unknown): node is { text: string } {
  return node !== null && typeof node === 'object' && 'tag' in node && node.tag === 'str' &&
    'text' in node && typeof node.text === 'string' &&
    (node.text.startsWith(' ') || node.text.startsWith('\t'))
}

/** A blank label has no carrier; no Djot label holds `]`, and `respellNoteKeys` replaces it. */
export function djotNoteKey(label: string): string { return label === '' ? ']' : label }
