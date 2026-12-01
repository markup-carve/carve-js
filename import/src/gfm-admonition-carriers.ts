import { defaultTreeAdapter, html as parse5Html, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { childNodes, type Node } from '../../src/ast.ts'
import { parseTree, type AdmonitionNode } from '../../src/index.ts'

interface Carrier { payload: string, width: number, closer: boolean }
interface Template { element: Html.Element, fields: AdmonitionNode }
interface OpenCarrier { marker: Carrier, template: Template, children: Html.ChildNode[] }

const PLACEHOLDER = /^carve-hub-raw-(\d+)$/u
// Numbered heads belong to other 0.1 carrier forms, not block containers.
const CARRIER = /^[ \t]*<!-- carve: ([^\r\n]*?) -->[ \t]*$/u
const FENCE = /^(:{3,})(?: (.*))?$/u
const SLOT = 'data-carve-gfm-carrier'

function closes(found: Carrier | undefined, top: Carrier | undefined): boolean {
  return found?.closer === true && top?.width === found.width
}

/** Only an entire block comment may carry a payload; inline HTML remains inline HTML. */
function payload(node: Html.ChildNode, raw: readonly { format: string, value: string }[]): string | undefined {
  if (!defaultTreeAdapter.isCommentNode(node)) return undefined
  const index = PLACEHOLDER.exec(node.data)?.[1]
  const kept = index === undefined ? undefined : raw[Number(index)]
  const value = kept?.format === 'html' ? kept.value : undefined
  const match = value === undefined ? null : CARRIER.exec(value)
  if (match === null) return undefined
  return match[1]!.replace(/--(\\*)\\>/gu, (_match, slashes: string) => `--${slashes}>`)
}

function marker(node: Html.ChildNode, raw: readonly { format: string, value: string }[]): Carrier | undefined {
  const carried = payload(node, raw)
  const fence = carried === undefined ? null : FENCE.exec(carried)
  if (fence === null) return undefined
  return { payload: carried!, width: fence[1]!.length, closer: fence[2] === undefined }
}

function parsedFields(marker: Carrier, preludes: readonly string[] = []): AdmonitionNode | undefined {
  const source = `${preludes.join('\n')}${preludes.length > 0 ? '\n' : ''}${marker.payload}\n%%\n${':'.repeat(marker.width)}\n`
  try {
    const blocks = parseTree(source).document.children
    return blocks.length === 1 && blocks[0]?.type === 'admonition' ? blocks[0] : undefined
  } catch { return undefined }
}

/** The native parser decides whether the opener is an admonition and keeps its fields verbatim. */
function opener(marker: Carrier): Template | undefined {
  if (marker.closer) return undefined
  const fields = parsedFields(marker)
  if (fields === undefined) return undefined
  const element = defaultTreeAdapter.createElement('aside', parse5Html.NS.HTML,
    [{ name: 'class', value: `admonition ${fields.kind}` }])
  return { element, fields }
}

function addOpener(found: Carrier, node: Html.ChildNode, open: Carrier[],
  elements: Map<Html.ChildNode, Template>): boolean {
  const template = opener(found)
  if (template === undefined) return true
  if (open.length > 0 && found.width <= open.at(-1)!.width) return false
  open.push(found)
  elements.set(node, template)
  return true
}

function pairable(nodes: readonly Html.ChildNode[], raw: readonly { format: string, value: string }[]):
  Map<Html.ChildNode, Template> | undefined {
  const open: Carrier[] = []
  const elements = new Map<Html.ChildNode, Template>()
  for (const node of nodes) {
    const found = marker(node, raw)
    if (found === undefined) continue
    if (!found.closer) {
      if (!addOpener(found, node, open, elements)) return undefined
      continue
    }
    const top = open.at(-1)
    if (closes(found, top)) open.pop()
    else if (top !== undefined) return undefined
  }
  return open.length === 0 ? elements : undefined
}

/** Attribute carrier lines immediately before an opener travel with that opener. */
function takePreludes(siblings: Html.ChildNode[], raw: readonly { format: string, value: string }[],
  marker: Carrier): AdmonitionNode | undefined {
  const preludes: string[] = []
  let at = siblings.length - 1
  while (at >= 0) {
    const node = siblings[at]!
    if (defaultTreeAdapter.isTextNode(node) && /^[ \t]*(?:\r?\n|\r)?[ \t]*$/u.test(node.value)) { at--; continue }
    const carried = payload(node, raw)
    if (carried === undefined || !/^\{[^{}\r\n]*\}$/u.test(carried)) break
    preludes.unshift(carried)
    at--
  }
  if (preludes.length === 0) return undefined
  const fields = parsedFields(marker, preludes)
  if (fields?.attrs === undefined) return undefined
  siblings.splice(at + 1)
  return fields
}

function applyPreludes(template: Template, siblings: Html.ChildNode[], raw: readonly { format: string, value: string }[],
  marker: Carrier): void {
  const fields = takePreludes(siblings, raw, marker)
  if (fields !== undefined) template.fields = fields
}

/** Reparent a balanced marker pair's HTML siblings under an admonition host. */
function pairSiblings(nodes: Html.ChildNode[], raw: readonly { format: string, value: string }[],
  fields: Map<string, AdmonitionNode>, token: string): void {
  const elements = pairable(nodes, raw)
  if (elements === undefined || elements.size === 0) return
  const host = nodes[0]?.parentNode ?? null
  const result: Html.ChildNode[] = []
  const open: OpenCarrier[] = []
  const append = (node: Html.ChildNode): void => { (open.at(-1)?.children ?? result).push(node) }
  for (const node of nodes) {
    const found = marker(node, raw)
    const template = elements.get(node)
    if (found !== undefined && template !== undefined) {
      applyPreludes(template, open.at(-1)?.children ?? result, raw, found)
      open.push({ marker: found, template, children: [] })
    } else if (closes(found, open.at(-1)?.marker)) {
      const frame = open.pop()!
      const { element } = frame.template
      for (const child of frame.children) defaultTreeAdapter.appendChild(element, child)
      element.parentNode = open.at(-1)?.template.element ?? host
      const key = `${token}${fields.size}`
      fields.set(key, frame.template.fields)
      element.attrs.push({ name: SLOT, value: key })
      append(element)
    } else append(node)
  }
  nodes.splice(0, nodes.length, ...result)
}

/** Pair markers at their HTML host, so list items and block quotes retain their actual nesting. */
export function restoreGfmAdmonitionCarriers(nodes: Html.ChildNode[], raw: readonly { format: string, value: string }[],
  input: string): Map<string, AdmonitionNode> {
  let token = 'CARVECARRIER'
  while (input.includes(token)) token += 'X'
  const fields = new Map<string, AdmonitionNode>()
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (!defaultTreeAdapter.isElementNode(node)) continue
    pairSiblings(node.childNodes, raw, fields, token)
    pending.push(...node.childNodes)
  }
  pairSiblings(nodes, raw, fields, token)
  return fields
}

function withoutPositions<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutPositions) as T
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'pos')
    .map(([key, child]) => [key, withoutPositions(child)])) as T
}

/** 0.1 drops each all-bold Markdown fallback line carried for a title or label. */
function dropFallbacks(node: AdmonitionNode, saved: AdmonitionNode): void {
  let remaining = Number(saved.title !== undefined) + Number(saved.groupLabel !== undefined)
  while (remaining > 0) {
    const paragraph = node.children[0]
    if (paragraph?.type !== 'paragraph' || paragraph.children[0]?.type !== 'strong') return
    const next = paragraph.children[1]
    if (next === undefined) node.children.shift()
    else if (next.type === 'soft_break' || next.type === 'hard_break') paragraph.children.splice(0, 2)
    else return
    remaining--
  }
}

/** Restore source fields after the HTML bridge maps the enclosed body to native blocks. */
function restoreFields(node: AdmonitionNode, fields: ReadonlyMap<string, AdmonitionNode>): void {
  const key = node.attrs?.keyValues?.find(([name]) => name === SLOT)?.[1]
  const saved = key === undefined ? undefined : fields.get(key)
  if (saved === undefined) return
  dropFallbacks(node, saved)
  node.kind = saved.kind
  if (saved.title === undefined) delete node.title
  else node.title = withoutPositions(saved.title)
  if (saved.groupLabel === undefined) delete node.groupLabel
  else node.groupLabel = saved.groupLabel
  if (saved.attrs === undefined) delete node.attrs
  else node.attrs = saved.attrs
}

export function restoreGfmAdmonitionFields(nodes: readonly Node[], fields?: ReadonlyMap<string, AdmonitionNode>): void {
  if (fields === undefined) return
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'admonition') restoreFields(node, fields)
    pending.push(...childNodes(node))
  }
}
