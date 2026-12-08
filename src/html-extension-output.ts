// C2-X-084 and C2-X-085: the host checks the structured output of an extension renderer, then writes it.
import { type Block, type Inline, type Node } from './ast.ts'
import { NODE_TABLE } from './ast-validate.ts'
import { type OutputNode } from './extensions/output.ts'
import {
  deniesUrl, escapeAttribute, escapeText, isDroppedAttribute, keyValue, loss, prefixAttribute, type Render, urlListValue,
} from './html-attributes.ts'
import { writeBlocks } from './html-block-core.ts'
import { inlineHtml } from './html-inline.ts'
import { URL_LIST_ATTRIBUTES } from './render-tables.ts'

/** C2-X-084: output nested deeper than this, the nodes of a `content` node not counted, fails the check. */
export const MAX_OUTPUT_DEPTH = 256

const ELEMENT_NAME = /^[A-Za-z][A-Za-z0-9-]*$/
const ATTRIBUTE_NAME = /^[A-Za-z][A-Za-z0-9_.:-]*$/
const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
])
const REFUSED_ELEMENTS: ReadonlySet<string> = new Set([
  'animate', 'applet', 'base', 'embed', 'frame', 'frameset', 'iframe', 'link', 'meta', 'noembed', 'noframes', 'noscript',
  'object', 'plaintext', 'script', 'set', 'style', 'template', 'title', 'xmp',
])
const URL_SINKS: ReadonlySet<string> = new Set(['href', 'xlink:href', 'src', 'action', 'poster', 'cite'])

/** Thrown for output that fails the check; the caller writes the fallback (C2-X-050). */
export class OutputCheckError extends Error {
  override readonly name = 'OutputCheckError'
}

function fail(message: string): never {
  throw new OutputCheckError(message)
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function checkAttributes(value: unknown, element: string): void {
  if (value === undefined) return
  if (!Array.isArray(value)) fail(`the attributes of ${element} are not a list`)
  const seen = new Set<string>()
  for (const pair of value as readonly unknown[]) {
    if (!Array.isArray(pair) || pair.length !== 2) fail(`an attribute of ${element} is not a name and value pair`)
    const [name, attributeValue] = pair as readonly unknown[]
    if (typeof name !== 'string' || !ATTRIBUTE_NAME.test(name)) fail(`invalid attribute name ${String(name)}`)
    if (typeof attributeValue !== 'string' && attributeValue !== true) fail(`the value of ${name} is not a string or true`)
    const folded = name.toLowerCase()
    if (seen.has(folded)) fail(`the attribute ${name} is written twice`)
    seen.add(folded)
  }
}

function checkChildren(value: unknown, depth: number, trustedRaw: boolean, optional: boolean): void {
  if (value === undefined && optional) return
  if (!Array.isArray(value)) fail('children are not a list')
  for (const child of value as readonly unknown[]) checkNode(child, depth + 1, trustedRaw)
}

function checkElement(node: Readonly<Record<string, unknown>>, depth: number, trustedRaw: boolean): void {
  const name = node['name']
  if (typeof name !== 'string' || !ELEMENT_NAME.test(name)) fail(`invalid element name ${String(name)}`)
  const folded = name.toLowerCase()
  if (REFUSED_ELEMENTS.has(folded)) fail(`the element ${name} is refused`)
  checkAttributes(node['attributes'], name)
  const children = node['children']
  if (VOID_ELEMENTS.has(folded) && Array.isArray(children) && children.length > 0) fail(`the void element ${name} has children`)
  checkChildren(children, depth, trustedRaw, true)
}

function checkContent(node: Readonly<Record<string, unknown>>): void {
  const block = node['block']
  if (typeof block !== 'boolean') fail('a content node has no boolean block')
  const depth = node['depth']
  if (depth !== undefined && (typeof depth !== 'number' || !Number.isInteger(depth) || depth < 0)) fail('invalid content depth')
  const nodes = node['nodes']
  if (!Array.isArray(nodes)) fail('the nodes of a content node are not a list')
  const role: readonly string[] = block ? NODE_TABLE.BLOCKS : NODE_TABLE.INLINES
  for (const child of nodes as readonly unknown[]) {
    if (!isRecord(child) || typeof child['type'] !== 'string' || !role.includes(child['type'])) {
      fail(`a content node holds a node that is not ${block ? 'a block' : 'an inline'}`)
    }
  }
}

function checkNode(node: unknown, depth: number, trustedRaw: boolean): void {
  if (depth > MAX_OUTPUT_DEPTH) fail(`output nested deeper than ${MAX_OUTPUT_DEPTH}`)
  if (!isRecord(node)) fail('a value is not an output node')
  switch (node['type']) {
    case 'element': return checkElement(node, depth, trustedRaw)
    case 'text':
      if (typeof node['value'] !== 'string') fail('a text node has no string value')
      return
    case 'fragment': return checkChildren(node['children'], depth, trustedRaw, false)
    case 'content': return checkContent(node)
    case 'raw':
      if (typeof node['html'] !== 'string') fail('a raw node has no string html')
      if (!trustedRaw) fail('a raw node from a renderer registered without trustedRaw')
      return
    default: fail(`unknown output node type ${String(node['type'])}`)
  }
}

/** C2-X-084: throws an OutputCheckError for output the host cannot write. */
export function checkOutput(output: unknown, trustedRaw: boolean): asserts output is OutputNode {
  checkNode(output, 1, trustedRaw)
}

/** What one serialization reads besides the output: the node a denial is reported on, and the imgFence exception. */
export interface OutputContext {
  readonly origin: Node
  /** C2-X-085, C2-X-059: the `src` of the `imgFence` image passes its `data:` URL. */
  readonly svgDataSource: boolean
}

function isSvgData(value: string): boolean {
  return value.startsWith('data:image/svg+xml')
}

/** C2-X-085: the value an output attribute is written with, or null where its name is dropped. */
function attributeValue(r: Render, element: string, name: string, value: string, context: OutputContext): string | null {
  const key = name.toLowerCase()
  if (isDroppedAttribute(key)) return null
  if (URL_SINKS.has(key)) {
    if (context.svgDataSource && key === 'src' && element === 'img' && isSvgData(value)) return value
    if (keyValue(key, value) === '' || deniesUrl(r, value)) {
      loss(r, context.origin, 'destination-denied', 'Blanked a denied destination scheme', 'error')
      return ''
    }
    return value
  }
  if (URL_LIST_ATTRIBUTES.has(key)) return urlListValue(r, key, keyValue(key, value), context.origin)
  return key === 'style' ? keyValue('style', value) : value
}

/** C2-H-223, C2-X-085: an output `name` is mapped on every element, as the tabs radio group needs (C2-X-048). */
function mapped(prefix: string, element: string, name: string, value: string): string {
  if (prefix === '') return value
  return name.toLowerCase() === 'name' ? prefix + value : prefixAttribute(prefix, name, value, element)
}

function writeAttributes(r: Render, element: string, pairs: readonly (readonly [string, string | true])[] | undefined,
  context: OutputContext): string {
  let out = ''
  for (const [name, value] of pairs ?? []) {
    if (value === true) {
      if (!isDroppedAttribute(name.toLowerCase())) out += ` ${name}`
      continue
    }
    const written = attributeValue(r, element, name, value, context)
    if (written !== null) out += ` ${name}="${escapeAttribute(mapped(r.settings.idPrefix, element, name, written))}"`
  }
  return out
}

/** The core HTML of blocks at `depth`, every line as the core writes it there (a raw HTML line keeps its column). */
export function blocksHtml(r: Render, nodes: readonly Block[], depth: number): string {
  const previous = r.out
  const bidi = r.bidi
  const count = r.count
  r.bidi = true
  let html = ''
  try {
    for (const node of nodes) {
      r.out = ''
      writeBlocks(r, [node], depth)
      if (r.out === '') continue
      // carve-js#5637: no fixed indent cut; a raw HTML line is written at its own column (C2-H-134).
      html += (html === '' ? '' : '\n') + r.out.slice(1)
    }
    return html
  } finally {
    r.out = previous
    r.bidi = bidi
    r.count = count
  }
}

export function inlinesHtml(r: Render, nodes: readonly Inline[]): string {
  const bidi = r.bidi
  r.bidi = true
  try { return inlineHtml(r, nodes) }
  finally { r.bidi = bidi }
}

/** C2-X-085: writes checked output with no whitespace of its own. */
export function serializeOutput(r: Render, output: OutputNode, context: OutputContext): string {
  switch (output.type) {
    case 'text': return escapeText(output.value)
    case 'raw': return output.html
    case 'fragment': return output.children.map((child) => serializeOutput(r, child, context)).join('')
    case 'content': return output.block
      ? blocksHtml(r, output.nodes as readonly Block[], output.depth ?? 0)
      : inlinesHtml(r, output.nodes as readonly Inline[])
    case 'element': {
      const open = `<${output.name}${writeAttributes(r, output.name.toLowerCase(), output.attributes, context)}>`
      if (VOID_ELEMENTS.has(output.name.toLowerCase())) return open
      const children = (output.children ?? []).map((child) => serializeOutput(r, child, context)).join('')
      return `${open}${children}</${output.name}>`
    }
  }
}
