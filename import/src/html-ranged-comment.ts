// C2-M-113: a ranged comment, the `comment-start` and `comment-end` spans Pandoc writes for a word processor comment.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import { type Inline } from '../../src/index.ts'
import {
  attr, attrs, classList, isCheckbox, isComment, isElement, isText, plain, renamedKeys, report, withoutClasses, withoutKeys,
  type HtmlContext,
} from './html-dom.ts'
import { isBlockElement, treatment } from './html-elements.ts'
import { inline } from './html-inline.ts'
import { carrierOrdinal } from './html-snippets.ts'

const RANGED_KEYS = { 'data-author': 'author', 'data-date': 'datetime' }

interface DocumentIndex {
  /** Each node's place in document order, and the last place of its descendants. */
  order: Map<Html.Node, [number, number]>
  /** The `comment-end` spans by `data-comment-id`, in document order. */
  ends: Map<string, [number, Html.Element][]>
  /** For each place, the number of nodes before it that give an inline. */
  holding: number[]
  /** The ends a comment read before them has claimed. */
  claimed: Set<Html.Element>
}

const INDEXES = new WeakMap<HtmlContext, DocumentIndex>()

/**
 * The walk's state: the ids of open starts, the carrier ordinals claimed so far, the carriers read as snippet uses, and
 * a context to read empty elements in without reporting or defining anything.
 */
interface Walk {
  pending: Set<string>, ordinals: Set<string>, uses: Set<Html.Element>, scratch: HtmlContext,
  cellBlocks: WeakMap<Html.Element, boolean>
}

type Slot = 'block' | 'inline'

const INLINE_CONTENT_BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dt', 'caption', 'figcaption', 'summary', 'legend'])
const TABLE_STRUCTURE = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr'])

function cellHasBlocks(element: Html.Element, walk: Walk): boolean {
  let blocks = walk.cellBlocks.get(element)
  if (blocks === undefined) {
    blocks = element.childNodes.some(node => isElement(node) && isBlockElement(node))
    walk.cellBlocks.set(element, blocks)
  }
  return blocks
}

/** A block-tag child of inline content is still offered to the inline reader. */
function childSlot(parent: Html.Node, parentSlot: Slot, child: Html.Node, walk: Walk): Slot {
  if (parentSlot === 'inline') return 'inline'
  if (isElement(parent as Html.ChildNode)) {
    const element = parent as Html.Element
    if (INLINE_CONTENT_BLOCKS.has(element.tagName)) return 'inline'
    if (TABLE_STRUCTURE.has(element.tagName)) return 'block'
    if ((element.tagName === 'td' || element.tagName === 'th') && !cellHasBlocks(element, walk)) return 'inline'
  }
  return isElement(child as Html.ChildNode) && isBlockElement(child as Html.Element) ? 'block' : 'inline'
}

function isRangeEndSpan(node: Html.Node): node is Html.Element {
  return isElement(node as Html.ChildNode) && (node as Html.Element).tagName === 'span' &&
    classList(node as Html.Element)[0] === 'comment-end'
}

function isRangeStart(node: Html.Element): boolean {
  return node.tagName === 'span' && classList(node)[0] === 'comment-start'
}

// C2-M-066: the inline reader reads any `<input>` as raw; a task box is taken by its item first.
function isRaw(node: Html.Element): boolean {
  return treatment(node) === 'raw' || node.tagName === 'input'
}

// C2-M-032: the first checkbox of a list item is its task box, and later ones are dropped; neither is read as an inline.
function isTaskBox(node: Html.Element): boolean {
  if (!isCheckbox(node)) return false
  const item = node.parentNode as Html.Element | null
  if (item?.tagName !== 'li') return false
  return ['ul', 'ol', 'menu'].includes((item.parentNode as Html.Element | null)?.tagName ?? '')
}

/** C2-H-186: whether the reader takes the element as a snippet use: the first well-formed inline carrier of its ordinal. */
function claimsUse(node: Html.Element, walk: Walk, slot: Slot): boolean {
  const carrier = carrierOrdinal(node)
  if (carrier === undefined || walk.ordinals.has(carrier.n)) return false
  // A block slot is offered to blockSnippet, which accepts only a paragraph with a block carrier.
  if (slot === 'block') {
    if (node.tagName === 'p' && carrier.mode === 'block') walk.ordinals.add(carrier.n)
    return false
  }
  if (carrier.mode !== 'inline') return false
  walk.ordinals.add(carrier.n)
  walk.uses.add(node)
  return true
}

/** C2-M-045, C2-M-049: the reader takes the value of these elements whole, never their child nodes as inlines. */
function readsValueWhole(node: Html.Node): boolean {
  return isElement(node as Html.ChildNode) && ['code', 'math'].includes((node as Html.Element).tagName)
}

/** An element whose content gives no inline of its own: a snippet use, dropped, kept whole as raw, or a comment's text. */
function isOpaque(node: Html.Node, walk: Walk): boolean {
  if (!isElement(node as Html.ChildNode)) return false
  const element = node as Html.Element
  return walk.uses.has(element) || treatment(element) === 'drop' || isRaw(element) || isRangeStart(element)
}

/** Whether a node gives an inline by itself: text, a snippet use, a comment or raw element kept, or a comment. */
function holds(node: Html.Node, context: HtmlContext, walk: Walk, slot: Slot): boolean {
  const child = node as Html.ChildNode
  if (isText(child)) return child.value !== ''
  if (isComment(child)) return context.rawHtml === true
  if (!isElement(child)) return false
  if (isTaskBox(child)) return false
  if (claimsUse(child, walk, slot)) return true
  if (treatment(child) === 'drop') return false
  if (isRaw(child)) return context.rawHtml === true
  return isRangeStart(child) && plain(child) !== ''
}

/**
 * C2-M-069: an inline element nothing in which gives an inline counts when the reader keeps a node for it, such as a span
 * with attributes. One that gives nothing is skipped when an element around it is read, so each is read once.
 */
function keepsEmpty(node: Html.Node, index: DocumentIndex, walk: Walk): boolean {
  if (!isElement(node as Html.ChildNode) || isOpaque(node, walk) || index.claimed.has(node as Html.Element)) return false
  const element = node as Html.Element
  if (isBlockElement(element) || isTaskBox(element)) return false
  walk.scratch.diagnostics.length = 0
  if (inline(element, walk.scratch).length > 0) return true
  walk.scratch.dropped!.add(element)
  return false
}

function documentRoot(node: Html.Node): Html.Node {
  let root = node
  while ('parentNode' in root && root.parentNode !== null) root = root.parentNode
  return root
}

/** Places `at` at `count` in document order. A start's end is the first later end of its id, which is dropped with it. */
function visit(index: DocumentIndex, walk: Walk, at: Html.Node, count: number, context: HtmlContext, slot: Slot): void {
  index.order.set(at, [count, count])
  const end = isRangeEndSpan(at)
  const claimed = end && walk.pending.delete(attr(at, 'data-comment-id') ?? '\0')
  if (claimed) index.claimed.add(at)
  const held = !claimed && holds(at, context, walk, slot)
  index.holding.push(index.holding[count]! + (held ? 1 : 0))
  // An opaque element or a claimed end that gives no inline here gives none to an element read around it.
  if (!held && (claimed || isOpaque(at, walk))) walk.scratch.dropped!.add(at as Html.Element)
  if (isElement(at as Html.ChildNode) && isRangeStart(at as Html.Element)) {
    walk.pending.add(attr(at as Html.Element, 'data-comment-id') ?? '\0')
  }
  if (!end) return
  const id = attr(at, 'data-comment-id') ?? '\0'
  const list = index.ends.get(id)
  if (list === undefined) index.ends.set(id, [[count, at]])
  else list.push([count, at])
}

/** One walk of the document, shared by every ranged comment of one import. */
function documentIndex(node: Html.Element, context: HtmlContext): DocumentIndex {
  const known = INDEXES.get(context)
  if (known !== undefined && known.order.has(node)) return known
  const index: DocumentIndex = { order: new Map(), ends: new Map(), holding: [0], claimed: known?.claimed ?? new Set() }
  const ordinals = new Set<string>()
  const scratch: HtmlContext = {
    ...context, diagnostics: [], definitions: new Map(), anchorKeys: new Set(), snippetOrdinals: ordinals, dropped: new WeakSet(),
    copyBudget: { ...context.copyBudget },
  }
  const walk: Walk = { pending: new Set(), ordinals, uses: new Set(), scratch, cellBlocks: new WeakMap() }
  let count = 0
  const stack: [Html.Node, boolean, Slot][] = [[documentRoot(node), false, 'block']]
  while (stack.length > 0) {
    const [at, closing, slot] = stack.pop()!
    if (closing) {
      const place = index.order.get(at)!
      place[1] = count - 1
      if (index.holding[count] === index.holding[place[0]] && keepsEmpty(at, index, walk)) index.holding[count]!++
      continue
    }
    visit(index, walk, at, count++, context, slot)
    stack.push([at, true, slot])
    const children = 'childNodes' in at && !isOpaque(at, walk) && !readsValueWhole(at) ? at.childNodes : []
    for (let i = children.length - 1; i >= 0; i--) stack.push([children[i]!, false, childSlot(at, slot, children[i]!, walk)])
  }
  INDEXES.set(context, index)
  return index
}

/** The first `comment-end` with the same id after the start and its descendants. */
function rangeEnd(index: DocumentIndex, id: string, last: number): Html.Element | undefined {
  const ends = index.ends.get(id) ?? []
  let low = 0
  let high = ends.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (ends[mid]![0] > last) high = mid
    else low = mid + 1
  }
  return ends[low]?.[1]
}

/** C2-M-113: a point comment at the start; its end is dropped, and a range with an inline in it is reported as lost. */
export function rangedComment(node: Html.Element, context: HtmlContext): Inline[] {
  // The walk's own read, as through an inline footnote's body, only asks whether a node is kept.
  if (context.dropped !== undefined) return plain(node) === '' ? [] : [{ type: 'critic_comment', value: plain(node) }]
  const index = documentIndex(node, context)
  const last = index.order.get(node)![1]
  const end = rangeEnd(index, attr(node, 'data-comment-id') ?? '\0', last)
  const value = plain(node)
  if (value === '') {
    report(context, node, 'import-element-dropped', 'Ranged comment with no text dropped')
    return []
  }
  if (end !== undefined && index.holding[index.order.get(end)![0]]! > index.holding[last + 1]!) {
    report(context, node, 'import-structure-repaired', 'Ranged comment read as a point: its range is lost')
  }
  const mapped = withoutKeys(withoutClasses(attrs(context, node), ['comment-start']), ['data-comment-id'])
  return [{ type: 'critic_comment', value, ...renamedKeys(mapped, RANGED_KEYS) }]
}

/** True for a `comment-end` that a ranged comment read before it has claimed. */
export function isRangeEnd(node: Html.Element, context: HtmlContext): boolean {
  return INDEXES.get(context)?.claimed.has(node) === true
}
