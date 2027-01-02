// Node repairs after the HTML import: comment lines and list comments, note labels, directives, tight lists and the
// task boxes of loose items.
import { type CompileContext, type HtmlExtension } from 'micromark-util-types'
import { TIGHT_PARAGRAPH } from './gfm-note-blocks.ts'
import { type Directive, directiveHtml } from 'micromark-extension-directive'
import { type DocumentNode } from '../../src/index.ts'
import { type CommentNode, type ListNode, type Node } from '../../src/ast.ts'
import { defaultTreeAdapter, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { ADMONITION_KINDS } from './html.ts'
import { renameNotes } from './note-keys.ts'
import { type GfmReferences } from './gfm-references.ts'
import { escapeHtml } from './hub-sink.ts'
import { append } from '../../src/append.ts'

/** C2-B-138: a line comment below an item that ends with a list is read into the last item of that list. */
function commentItem(list: ListNode, comment: CommentNode): ListNode['children'][number] | undefined {
  let item = list.children.at(-1)
  if (comment.form !== 'line') return item
  for (let last = item?.children.at(-1); last?.type === 'list' && last.children.length > 0; last = item?.children.at(-1)) {
    item = last.children.at(-1)
  }
  return item
}

/** A comment following a GFM list belongs to its last item, including within a quote or list item. */
export function attachListComments(children: Node[]): void {
  for (const child of children) {
    if ('children' in child && Array.isArray(child.children)) attachListComments(child.children as Node[])
  }
  for (let at = 1; at < children.length; at++) {
    const before = children[at - 1]
    const comment = children[at]
    if (before?.type !== 'list' || comment?.type !== 'comment') continue
    const item = commentItem(before, comment)
    if (item === undefined) continue
    item.children.push(comment)
    children.splice(at, 1)
    at--
  }
}

/**
 * A comment after a GFM soft break occupies its own line in the native tree. A run of line comments that opens a
 * paragraph of an item leaves it, wherever the paragraph sits in the item (C2-B-138, C2-W-002).
 */
export function splitLineComments(nodes: Node[], inItem = false): void {
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    if ('children' in node && Array.isArray(node.children)) splitLineComments(node.children as Node[], node.type === 'list_item')
    const leading = leadingComment(node, inItem)
    if (leading !== null) {
      nodes.splice(at, 1, ...leading)
      at += leading.length - 1
      continue
    }
    // A comment that interrupts a tight item's paragraph stays in it (splitBlockPlaceholders).
    const trailing = trailingComment(node, inItem)
    if (trailing !== null) {
      nodes.splice(at + 1, 0, trailing)
      at++
    }
  }
}

function leadingComment(node: Node, inItem: boolean): Node[] | null {
  if (node.type !== 'paragraph' || !inItem) return null
  const comments: CommentNode[] = []
  let at = 0
  for (let child = node.children[0]; child?.type === 'comment' && child.form === 'line' &&
    (node.children[at + 1] === undefined || node.children[at + 1]?.type === 'soft_break'); child = node.children[at]) {
    comments.push(child)
    at += 2
  }
  if (comments.length === 0) return null
  const rest = node.children.slice(at)
  return rest.length > 0 ? [...comments, { ...node, children: rest }] : comments
}

function trailingComment(node: Node, inItem: boolean): CommentNode | null {
  if (node.type !== 'paragraph' || inItem) return null
  const last = node.children.at(-1)
  if (last?.type !== 'comment' || node.children.at(-2)?.type !== 'soft_break') return null
  node.children.splice(-2)
  return { ...last, form: 'line' }
}

export function gfmNoteKey(tableFootnotes: Map<string, string> | undefined): (key: string) => string {
  return key => {
    const decoded = tableFootnotes?.get(key) ?? key
    try { return decodeURIComponent(decoded).toLowerCase() } catch { return decoded.toLowerCase() }
  }
}

/** Micromark's note ids are lower-cased and percent-encoded; each note takes its first definition's label as written (C2-I-079). */
export function restoreNoteLabels(children: DocumentNode['children'], references: GfmReferences,
  tableFootnotes: Map<string, string> | undefined): Map<string, string> {
  const labels = new Map<string, string>()
  if (references.notes.length === 0) return labels
  // Table cell labels stay encoded: a literal `|` would split the cell.
  const tableKeys = new Set(tableFootnotes?.values())
  for (const note of references.notes) {
    if (labels.has(note.key) || tableKeys.has(note.key)) continue
    labels.set(note.key, note.sourceKey.replace(/[\t\n\r ]+/gu, ' ').replace(/^ | $/gu, ''))
  }
  renameNotes(children, labels)
  return labels
}

function directiveAttributes(node: Directive, extraClass?: string): string {
  const entries = Object.entries(node.attributes ?? {})
  const classes = [extraClass, entries.find(([key]) => key === 'class')?.[1]].filter(Boolean).join(' ')
  return [...(classes ? [['class', classes]] : []), ...entries.filter(([key]) => key !== 'class')]
    .map(([key, value]) => ` ${key}="${escapeHtml(value ?? '')}"`).join('')
}

/** A container directive of an admonition kind is the Carve admonition carrier; any other directive a classed div or span. */
export function directiveHandlers(): HtmlExtension {
  function container(this: CompileContext, node: Directive): void {
    const known = (ADMONITION_KINDS as readonly string[]).includes(node.name)
    this.tag(known ? `<aside${directiveAttributes(node, `admonition ${node.name}`)}>` : `<div${directiveAttributes(node, node.name)}>`)
    if (node.label) this.tag(`<p class="admonition-title">${node.label}</p>`)
    if (node.content) this.raw(node.content)
    this.tag(known ? '</aside>' : '</div>')
  }
  function any(this: CompileContext, node: Directive): boolean {
    if (node.type === 'containerDirective') container.call(this, node)
    else if (node.type === 'leafDirective') this.tag(`<div${directiveAttributes(node, node.name)}><p>${node.label ?? ''}</p></div>`)
    else this.tag(`<span${directiveAttributes(node, node.name)}>${node.label ?? ''}</span>`)
    return true
  }
  return directiveHtml({ '*': any })
}

function isLooseParagraph(node: Html.ChildNode): boolean {
  return defaultTreeAdapter.isElementNode(node) && node.tagName === 'p' && !node.attrs.some(entry => entry.name === TIGHT_PARAGRAPH)
}

/**
 * Both libraries write a tight list's paragraphs bare and a loose list's in `<p>`; the HTML alone reads an item of
 * several blocks as loose (C2-M-033), so the hub marks each list without an item paragraph with `data-carve-tight`.
 * A tight Djot list has the mark already (djotTight), since its attributed paragraphs are written in `<p>`.
 */
export function markTightLists(nodes: Html.ChildNode[]): void {
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined || !defaultTreeAdapter.isElementNode(node)) continue
    append(pending, defaultTreeAdapter.getChildNodes(node))
    if (node.tagName === 'p' && node.attrs.length > 0) node.attrs = node.attrs.filter(entry => entry.name !== TIGHT_PARAGRAPH)
    if (node.tagName !== 'ul' && node.tagName !== 'ol') continue
    if (node.attrs.some(entry => entry.name === 'data-carve-tight')) continue
    const items = node.childNodes.filter(child => defaultTreeAdapter.isElementNode(child) && child.tagName === 'li')
    const loose = items.some(item => defaultTreeAdapter.getChildNodes(item as Html.Element).some(isLooseParagraph))
    if (!loose) node.attrs.push({ name: 'data-carve-tight', value: '' })
  }
}

/** GFM puts a task box inside the paragraph of a loose item; the HTML mapping reads a box directly under the item. */
function generatedTaskBox(node: Html.ChildNode | undefined): node is Html.Element {
  return node !== undefined && defaultTreeAdapter.isElementNode(node) && node.tagName === 'input' &&
    node.attrs.some(entry => entry.name === 'data-carve-import-task')
}

export function liftLooseTaskBoxes(nodes: Html.ChildNode[]): void {
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined || !defaultTreeAdapter.isElementNode(node)) continue
    append(pending, defaultTreeAdapter.getChildNodes(node))
    if (node.tagName === 'input') {
      node.attrs = node.attrs.filter(entry => entry.name !== 'data-carve-import-task')
      continue
    }
    if (node.tagName !== 'li') continue
    const first = node.childNodes.find(child => !defaultTreeAdapter.isTextNode(child) || child.value.trim() !== '')
    if (first === undefined || !defaultTreeAdapter.isElementNode(first) || first.tagName !== 'p') continue
    const box = first.childNodes.find(child => !defaultTreeAdapter.isTextNode(child) || child.value.trim() !== '')
    if (!generatedTaskBox(box)) continue
    box.attrs = box.attrs.filter(entry => entry.name !== 'data-carve-import-task')
    first.childNodes.splice(first.childNodes.indexOf(box), 1)
    const after = first.childNodes[0]
    if (after !== undefined && defaultTreeAdapter.isTextNode(after) && after.value.startsWith(' ')) {
      after.value = after.value.slice(1)
    }
    node.childNodes.splice(node.childNodes.indexOf(first), 0, box)
    box.parentNode = node
  }
}
