// HTML list and task-item reading.
import type { ListItemNode, ListNode, Task } from '../../src/index.ts'
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import {
  attr, attrs, content, elements, has, ignoredCarrier, isBlank, isCheckbox, isComment, isElement, isRawSpan, isText, report,
  withoutClasses, type HtmlContext,
} from './html-dom.ts'
import { TASK_NO_STATE } from '../../src/tree-tables.ts'
import { isTaskMark } from '../../src/ast-nested-types.ts'
import { htmlInteger } from './html-budget.ts'
import { isImage, isImageRun, isPhrasing, isRaw, withoutStyle } from './html-shared.ts'
import { type Block } from '../../src/ast.ts'

type BodyReader = (nodes: Html.ChildNode[], host: Html.ChildNode, context: HtmlContext) => Block[]

function listMarker(node: Html.Element, context: HtmlContext): ListNode['marker'] {
  const carried = attr(node, 'data-marker')
  if (node.tagName !== 'ol') {
    if (carried === undefined || carried === '-' || carried === '*') return { kind: 'bullet', char: carried ?? '-' }
    ignoredCarrier(context, node, 'data-marker', 'the bullet is not a list marker')
    return { kind: 'bullet', char: '-' }
  }
  if (carried !== undefined) ignoredCarrier(context, node, 'data-marker', 'an ordered list has no bullet')
  const type = attr(node, 'type')
  const style = type === 'a' || type === 'A' || type === 'i' || type === 'I' ? type : '1'
  const start = listStart(node, context, style === '1' ? 0 : 1)
  return { kind: 'ordered', style, delimiter: attr(node, 'data-delim') === ')' ? ')' : '.',
    ...(start !== undefined && start !== 1 ? { start } : {}) }
}

// C2-M-031, C2-B-219: a start lies between 0 and 999999999.
const MAX_START = 999_999_999

/**
 * C2-M-031, C2-B-045: the `start` of `<ol>` as an HTML integer; one below `least`, which is 1 on a list of letters
 * or roman numerals, or above the bound is dropped and reported.
 */
function listStart(node: Html.Element, context: HtmlContext, least: number): number | undefined {
  const start = htmlInteger(attr(node, 'start'))
  if (start === undefined || (start >= least && start <= MAX_START)) return start
  report(context, node, 'import-attribute-dropped', `Attribute start of ol dropped: ${start} lies outside ${least} to 999999999`)
  return undefined
}

/** C2-H-034: the attribute-free first `<p>` of an item, after whitespace and the task box, which a tight list leaves bare. */
function firstParagraph(item: Html.Element): Html.Element | undefined {
  for (const entry of content(item)) {
    if (isBlank(entry)) continue
    if (!isElement(entry)) return undefined
    if (entry.tagName === 'p') return entry.attrs.length === 0 ? entry : undefined
    if (entry.tagName !== 'input') return undefined
  }
  return undefined
}

/** C2-H-034: a loose list writes the first paragraph of an item as `<p>`, which a tight list leaves bare. */
function hasLooseItem(node: Html.Element): boolean {
  return elements(node).some(item => item.tagName === 'li' && firstParagraph(item) !== undefined)
}

/**
 * C2-H-018: a `<p>` that a tight list keeps because its bare run would not import as that paragraph: its content is
 * only `<img>` elements, whitespace and comments (C2-M-013), or the next block of the item is a bare `<img>` (C2-M-012).
 */
function isKeptParagraph(item: Html.Element, paragraph: Html.Element): boolean {
  const solid = content(paragraph).filter(entry => !isBlank(entry))
  if (isImageRun(solid) || solid.length > 0 && solid.every(entry => isRaw(entry) || isElement(entry) && isRawSpan(entry))) return true
  const siblings = content(item)
  // A comment is part of a run (C2-M-012), so it does not stand between the paragraph and the image.
  const next = siblings.slice(siblings.indexOf(paragraph) + 1).find(entry => !isBlank(entry) && !isComment(entry))
  return next !== undefined && isImage(next)
}

/** C2-H-186: `data-carve-tight` is ignored where an item writes its first paragraph as an element it does not keep. */
function contradictsTight(node: Html.Element): boolean {
  return elements(node).some(item => {
    if (item.tagName !== 'li') return false
    const paragraph = firstParagraph(item)
    return paragraph !== undefined && !isKeptParagraph(item, paragraph)
  })
}

/**
 * C2-H-186: `data-carve-loose` is ignored where an item holds a run that C2-M-012 reads as a paragraph, other than an
 * image run of C2-M-013, since a loose list writes every paragraph in `<p>`. A task box, also in its label, is no part of
 * the run (C2-M-032).
 */
function hasBareRun(node: Html.Element): boolean {
  return elements(node).some(item => {
    if (item.tagName !== 'li') return false
    let run: Html.ChildNode[] = []
    const paragraph = (): boolean => {
      const solid = run.filter(entry => !isBlank(entry))
      run = []
      return solid.length > 0 && !solid.every(isRaw)
        && !isImageRun(solid)
    }
    const label = labeledBox(item)?.label
    for (const entry of content(item)) {
      if (entry === label || (isElement(entry) && isCheckbox(entry))) continue
      if (isPhrasing(entry) || isImage(entry) || isComment(entry)) run.push(entry)
      else if (paragraph()) return true
    }
    return paragraph()
  })
}

/** C2-H-185, C2-H-186: the spacing an accepted carrier gives, or undefined where neither is accepted. */
function carriedSpacing(node: Html.Element, items: ListItemNode[], context: HtmlContext): 'tight' | 'loose' | undefined {
  const tight = has(node, 'data-carve-tight')
  const loose = has(node, 'data-carve-loose')
  if (tight && loose) {
    ignoredCarrier(context, node, 'data-carve-tight and data-carve-loose', 'the two spacing carriers contradict each other')
    return undefined
  }
  if (tight) {
    if (!contradictsTight(node)) return 'tight'
    ignoredCarrier(context, node, 'data-carve-tight', 'an item writes its first paragraph as an element')
    return undefined
  }
  if (!loose) return undefined
  if (items.length > 1 && !hasBareRun(node)) return 'loose'
  ignoredCarrier(context, node, 'data-carve-loose',
    items.length > 1 ? 'an item holds a bare paragraph run' : 'a list with one item is tight')
  return undefined
}

/**
 * C2-H-138: a spacing carrier says how the list was spaced; without an accepted one the HTML is read as it stands
 * (C2-M-033, C2-H-197). A list with one item is tight (C2-B-062).
 */
function listSpacing(node: Html.Element, items: ListItemNode[], context: HtmlContext): 'tight' | 'loose' {
  const carried = carriedSpacing(node, items, context)
  if (carried !== undefined) return carried
  if (items.length <= 1) return 'tight'
  if (hasLooseItem(node)) return 'loose'
  return items.some(item => item.children.filter(child => child.type !== 'list').length > 1) ? 'loose' : 'tight'
}

/** C2-M-034, C2-M-070: a child of a list that is no item is dropped and reported, and so is a list with no item. */
export function htmlList(node: Html.Element, context: HtmlContext, bodyBlocks: BodyReader): ListNode[] {
  for (const child of content(node)) {
    if (isBlank(child) || isComment(child) || (isElement(child) && child.tagName === 'li')) continue
    report(context, child, 'import-structure-repaired', 'Non-item child of an HTML list dropped')
  }
  const items = elements(node).filter(child => child.nodeName === 'li').map(child => listItem(child, context, bodyBlocks))
  if (items.length === 0) {
    report(context, node, 'import-structure-repaired', 'HTML list with no item dropped')
    return []
  }
  const tasks = items.some(item => item.task !== undefined)
  const editor = tasks && attr(node, 'data-type') === 'taskList' ? ['data-type'] : []
  const mapped = attrs(context, node, ['start', 'type', 'data-delim', ...editor])
  return [{ type: 'list', children: items, marker: listMarker(node, context), spacing: listSpacing(node, items, context),
    ...(tasks ? withoutClasses(mapped, ['task-list']) : mapped) }]
}

/** C2-M-032: the mark of a task item: a known state attribute, or else the box's `checked`. */
function taskMark(node: Html.Element, checkbox: Html.Element, context: HtmlContext): Task['mark'] {
  const state = attr(node, 'data-task-state')
  if (state !== undefined && isTaskMark(state) && !TASK_NO_STATE.includes(state)) return state
  if (state !== undefined) report(context, node, 'import-attribute-dropped', `Unknown task state ${state} dropped`)
  return attr(checkbox, 'checked') !== undefined || attr(node, 'data-checked') === 'true' ? 'x' : ' '
}

/** The box that an attribute-free `<label>` leading the item holds alone, as Tiptap writes a task item. */
function labeledBox(node: Html.Element): { label: Html.Element, box: Html.Element } | undefined {
  const label = content(node).find(child => !isBlank(child))
  if (label === undefined || !isElement(label) || label.tagName !== 'label' || label.attrs.length > 0) return undefined
  const solid = content(label).filter(child => !isBlank(child) && !isEmptySpan(child))
  const box = solid[0]
  return solid.length === 1 && box !== undefined && isElement(box) && isCheckbox(box) ? { label, box } : undefined
}

function isEmptySpan(node: Html.ChildNode): boolean {
  return isElement(node) && node.tagName === 'span' && node.attrs.length === 0 && content(node).every(isBlank)
}

/** The item's nodes without its box; after a labeled box, an attribute-free `<div>` is the item body. */
function itemNodes(node: Html.Element, checkbox: Html.Element | undefined, label: Html.Element | undefined): Html.ChildNode[] {
  const nodes = content(node).filter(child => child !== checkbox && child !== label)
  if (label === undefined) return nodes
  const at = nodes.findIndex(child => !isBlank(child))
  const body = nodes[at]
  if (body === undefined || !isElement(body) || body.tagName !== 'div' || body.attrs.length > 0) return nodes
  return [...nodes.slice(0, at), ...content(body), ...nodes.slice(at + 1)]
}

/** C2-M-032: the editor markers of a task item: Tiptap's `data-checked` state and `data-type`. */
function taskMarkers(node: Html.Element): string[] {
  const checked = attr(node, 'data-checked')
  return [
    ...(checked === 'true' || checked === 'false' ? ['data-checked'] : []),
    ...(attr(node, 'data-type') === 'taskItem' ? ['data-type'] : []),
  ]
}

/** C2-H-032, C2-H-033: the box of a task item, its state, and the class and style every render gives the item. */
function listItem(node: Html.Element, context: HtmlContext, bodyBlocks: BodyReader): ListItemNode {
  const labeled = labeledBox(node)
  const direct = elements(node).filter(isCheckbox)
  const [checkbox, ...further] = labeled === undefined ? direct : [labeled.box, ...direct]
  // C2-M-032: each box after the first is dropped, also with rawHtml on.
  for (const box of further) report(context, box, 'import-element-dropped', 'A further checkbox of a task item dropped')
  if (checkbox?.attrs.some(entry => !['type', 'checked', 'disabled', 'aria-label'].includes(entry.name)) === true) {
    report(context, checkbox, 'import-attribute-dropped', 'Checkbox attributes outside task state dropped')
  }
  const nodes = itemNodes(node, checkbox, labeled?.label)
  const lead = nodes[0]
  if (checkbox && lead !== undefined && isText(lead) && lead.value.startsWith(' ')) {
    nodes[0] = { ...lead, value: lead.value.slice(1) }
  }
  const kept = nodes.filter(child => !further.some(box => box === child))
  // C2-M-032, C2-M-053: only a task item reads `data-task-state` into its mark; any other item keeps it as a key.
  const mapped = attrs(context, node, checkbox ? ['data-task-state', ...taskMarkers(node)] : [])
  const own = checkbox ? withoutStyle(withoutClasses(mapped, ['task'])) : mapped
  const task = checkbox ? { task: { mark: taskMark(node, checkbox, context) } } : {}
  return { type: 'list_item', children: bodyBlocks(kept, node, context), ...task, ...own }
}
