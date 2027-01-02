import { defaultTreeAdapter, html as parse5Html, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { childNodes, type Attrs, type Node } from '../../src/ast.ts'
import { parseTree } from '../../src/index.ts'
import type { RawPlaceholders } from './raw-placeholders.ts'
import { append } from '../../src/append.ts'
import { spliceAll } from '../../src/arrays.ts'

interface Marker { depth: number, kind: 'term' | 'description' | 'closer' }
interface OpenList { list: Html.Element, description: Html.Element | undefined }

// CARVE-P11-063: depth 2 and deeper follows `carve:` directly; only definition-list markers carry one.
const MARKER = /^[ \t]*<!-- carve:([2-9]|[1-9]\d+)?(?: (::[ \t][^\r\n]*?|:))? -->[ \t]*$/u
const PRELUDE = /^[ \t]*<!-- carve: (\{[^{}\r\n]*\}) -->[ \t]*$/u
const SLOT = 'data-carve-gfm-list'

interface Slots { token: string, attrs: Map<string, Attrs> }

function rawComment(node: Html.ChildNode, raw: RawPlaceholders): string | undefined {
  if (!defaultTreeAdapter.isCommentNode(node)) return undefined
  const kept = raw.fromCommentData(node.data)
  return kept?.format === 'html' ? kept.value : undefined
}

function marker(node: Html.ChildNode, raw: RawPlaceholders): Marker | undefined {
  const value = rawComment(node, raw)
  const match = value === undefined ? null : MARKER.exec(value)
  if (match === null) return undefined
  const depth = match[1] === undefined ? 1 : Number(match[1])
  const payload = match[2]
  return { depth, kind: payload === undefined ? 'closer' : payload === ':' ? 'description' : 'term' }
}

function blank(node: Html.ChildNode): boolean {
  return defaultTreeAdapter.isTextNode(node) && /^[ \t\r\n]*$/u.test(node.value)
}

function element(node: Html.ChildNode | undefined, tag: string): node is Html.Element {
  return node !== undefined && defaultTreeAdapter.isElementNode(node) && node.tagName === tag
}

/** The all-bold paragraph 0.1 writes for a term: its single `strong` holds the term content. */
function fallbackTerm(nodes: readonly Html.ChildNode[], from: number): { at: number, strong: Html.Element } | undefined {
  let at = from
  while (at < nodes.length && blank(nodes[at]!)) at++
  const paragraph = nodes[at]
  if (!element(paragraph, 'p')) return undefined
  const inner = paragraph.childNodes.filter(child => !blank(child))
  return inner.length === 1 && element(inner[0], 'strong') ? { at, strong: inner[0] } : undefined
}

/** A term continues the list at its depth or opens one inside the description one level up. */
function openTerm(lists: boolean[], depth: number): boolean {
  if (depth === lists.length) lists[depth - 1] = false
  else if (depth === lists.length + 1 && (depth === 1 || lists.at(-1) === true)) lists.push(false)
  else return false
  return true
}

/** A description or closer belongs to the innermost open list. */
function describeOrClose(lists: boolean[], seen: Marker): boolean {
  if (seen.depth !== lists.length) return false
  if (seen.kind === 'description') lists[seen.depth - 1] = true
  else lists.pop()
  return true
}

/**
 * carrierDepthsPair in 0.1.17: a nested list opens only inside a description of the list one level up. A block between
 * a term's fallback and the next marker has no slot in the list, so the set is not one 0.1 wrote.
 */
function balanced(nodes: readonly Html.ChildNode[], raw: RawPlaceholders): boolean {
  const lists: boolean[] = []
  let found = false
  let afterTerm = false
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    const seen = marker(node, raw)
    if (seen === undefined) {
      if (afterTerm && !blank(node)) return false
      continue
    }
    found = true
    afterTerm = seen.kind === 'term'
    if (seen.kind === 'term') {
      const fallback = fallbackTerm(nodes, at + 1)
      if (fallback === undefined || !openTerm(lists, seen.depth)) return false
      at = fallback.at
    } else if (!describeOrClose(lists, seen)) return false
  }
  return found && lists.length === 0
}

function create(tag: string): Html.Element {
  return defaultTreeAdapter.createElement(tag, parse5Html.NS.HTML, [])
}

function term(list: Html.Element, strong: Html.Element): void {
  const dt = create('dt')
  for (const child of [...strong.childNodes]) {
    defaultTreeAdapter.detachNode(child)
    defaultTreeAdapter.appendChild(dt, child)
  }
  defaultTreeAdapter.appendChild(list, dt)
}

/** Attribute carrier lines immediately before a list's first term travel with that list, as 0.1 read them. */
function takePreludes(siblings: Html.ChildNode[], raw: RawPlaceholders, list: Html.Element, slots: Slots): void {
  const preludes: string[] = []
  let at = siblings.length - 1
  while (at >= 0) {
    const node = siblings[at]!
    if (blank(node)) { at--; continue }
    const value = rawComment(node, raw)
    const match = value === undefined ? null : PRELUDE.exec(value)
    if (match === null) break
    preludes.unshift(match[1]!.replace(/--(\\*)\\>/gu, (_match, slashes: string) => `--${slashes}>`))
    at--
  }
  if (preludes.length === 0) return
  let parsed: Node | undefined
  try { parsed = parseTree(`${preludes.join('\n')}\n:: t\n: d\n`).document.children[0] } catch { return }
  if (parsed?.type !== 'definition_list' || parsed.attrs === undefined) return
  for (const node of siblings.splice(at + 1)) node.parentNode = null
  const key = `${slots.token}${slots.attrs.size}`
  slots.attrs.set(key, parsed.attrs)
  list.attrs.push({ name: SLOT, value: key })
}

/** Rebuild one host's definition lists from balanced 0.1 roundtrip markers; an unbalanced set stays comments. */
function pairSiblings(nodes: Html.ChildNode[], raw: RawPlaceholders, slots: Slots): void {
  if (!balanced(nodes, raw)) return
  const host = nodes[0]?.parentNode ?? null
  const result: Html.ChildNode[] = []
  const open: OpenList[] = []
  const append = (node: Html.ChildNode): void => {
    const top = open.at(-1)
    if (top === undefined) { node.parentNode = host; result.push(node); return }
    if (top.description !== undefined) defaultTreeAdapter.appendChild(top.description, node)
  }
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    const seen = marker(node, raw)
    if (seen === undefined) { append(node); continue }
    if (seen.kind === 'closer') { open.pop(); continue }
    if (seen.kind === 'description') {
      const top = open.at(-1)!
      top.description = create('dd')
      defaultTreeAdapter.appendChild(top.list, top.description)
      continue
    }
    if (seen.depth > open.length) {
      const list = create('dl')
      takePreludes(open.at(-1)?.description?.childNodes ?? result, raw, list, slots)
      append(list)
      open.push({ list, description: undefined })
    }
    const top = open.at(-1)!
    top.description = undefined
    const fallback = fallbackTerm(nodes, at + 1)!
    term(top.list, fallback.strong)
    at = fallback.at
  }
  spliceAll(nodes, 0, nodes.length, result)
}

/** Restore 0.1 Markdown roundtrip definition lists at each HTML host before admonition carriers pair. */
export function restoreGfmDefinitionCarriers(nodes: Html.ChildNode[], raw: RawPlaceholders, input: string): Map<string, Attrs> {
  let token = 'CARVELIST'
  while (input.includes(token)) token += 'X'
  const slots: Slots = { token, attrs: new Map() }
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (!defaultTreeAdapter.isElementNode(node)) continue
    pairSiblings(node.childNodes, raw, slots)
    append(pending, node.childNodes)
  }
  pairSiblings(nodes, raw, slots)
  return slots.attrs
}

/** Put each carried attribute block back on its list once the HTML bridge has mapped the tree. */
export function restoreGfmDefinitionAttrs(nodes: readonly Node[], attrs?: ReadonlyMap<string, Attrs>): void {
  if (attrs === undefined || attrs.size === 0) return
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()!
    const key = node.type === 'definition_list' ? node.attrs?.keyValues?.find(([name]) => name === SLOT)?.[1] : undefined
    const saved = key === undefined ? undefined : attrs.get(key)
    if (node.type === 'definition_list' && saved !== undefined) node.attrs = saved
    append(pending, childNodes(node))
  }
}
