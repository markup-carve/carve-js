// C2-X-084 and C2-X-085: the host checks the structured output of an extension renderer, then writes it.
import { type Inline, isRecord, type Node } from './ast.ts'
import { NODE_TABLE } from './ast-validate.ts'
import type { ContentOutput, ElementOutput, OutputAttribute, OutputNode } from './extensions/output.ts'
import type { ExtensionRenderer } from './extensions/types.ts'
import { followsHostDepth } from './extensions/block-indent.ts'
import {
  deniesUrl, escapeAttribute, escapeText, type ContentRequest, type ContentWriter, type ExtensionBlocks,
  type ExtensionContent,
  type ExtensionWriter, keyValue, loss,
  prefixAttribute, type Render, urlListValue,
} from './html-attributes.ts'
import { pushReversed } from './arrays.ts'
import { isDroppedAttribute } from './carrier-names.ts'
import { URL_LIST_ATTRIBUTES } from './render-tables.ts'

/** C2-X-084: output nested deeper than this, the nodes of a `content` node not counted, fails the check. */
export const MAX_OUTPUT_DEPTH = 256

const ELEMENT_NAME = /^[A-Za-z][A-Za-z0-9-]*$/
const ATTRIBUTE_NAME = /^[A-Za-z_][A-Za-z0-9_.:-]*$/
const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
])
const REFUSED_ELEMENTS: ReadonlySet<string> = new Set([
  'animate', 'applet', 'base', 'embed', 'frame', 'frameset', 'iframe', 'link', 'meta', 'noembed', 'noframes', 'noscript',
  'object', 'plaintext', 'script', 'set', 'style', 'template', 'title', 'xmp',
])
const URL_SINKS: ReadonlySet<string> = new Set(['href', 'xlink:href', 'src', 'action', 'poster', 'cite'])
const BLOCK_TYPES: ReadonlySet<string> = new Set(NODE_TABLE.BLOCKS)
const INLINE_TYPES: ReadonlySet<string> = new Set(NODE_TABLE.INLINES)
/** Names that passed the check once; a renderer writes the same few names again and again. */
const CHECKED_ELEMENTS = new Set<string>()
const CHECKED_ATTRIBUTES = new Set<string>()
const NAME_CACHE_LIMIT = 4096

function remember(cache: Set<string>, name: string): void {
  if (cache.size < NAME_CACHE_LIMIT) cache.add(name)
}

function validAttributeName(name: string): boolean {
  if (CHECKED_ATTRIBUTES.has(name)) return true
  if (!ATTRIBUTE_NAME.test(name)) return false
  remember(CHECKED_ATTRIBUTES, name)
  return true
}

/** C2-X-059, C2-X-085: the standard imgFence renderers, whose image alone passes its sanitized `data:` URL. */
const SVG_DATA_RENDERERS = new WeakSet<ExtensionRenderer>()

/** Marks a renderer as the standard imgFence renderer; only `extensions/blocks/img-fence.ts` calls this. */
export function admitSvgDataSource(renderer: ExtensionRenderer): ExtensionRenderer {
  SVG_DATA_RENDERERS.add(renderer)
  return renderer
}

export function admitsSvgDataSource(renderer: ExtensionRenderer): boolean {
  return SVG_DATA_RENDERERS.has(renderer)
}

/** Thrown for output that fails the check; the caller writes the fallback (C2-X-050). */
export class OutputCheckError extends Error {
  override readonly name = 'OutputCheckError'
}

function fail(message: string): never {
  throw new OutputCheckError(message)
}

// The checks below read output nodes as typed, but a renderer is host code that may return any value at run time, so
// every field is tested as if untyped.

/** Whether a value typed as a list is one at run time, without narrowing it to `any[]`. */
function isList<T>(value: readonly T[]): boolean {
  return Array.isArray(value)
}

function isPair(pair: OutputAttribute): boolean {
  return isList(pair) && pair.length === 2
}

function checkAttributes(pairs: readonly OutputAttribute[] | undefined, element: string): void {
  if (pairs === undefined) return
  if (!isList(pairs)) fail(`the attributes of ${element} are not a list`)
  for (const [at, pair] of pairs.entries()) {
    if (!isPair(pair)) fail(`an attribute of ${element} is not a name and value pair`)
    const [name, value] = pair
    if (typeof name !== 'string' || !validAttributeName(name)) fail(`invalid attribute name ${String(name)}`)
    if (typeof value !== 'string' && value !== true) fail(`the value of ${name} is not a string or true`)
    if (at > 0 && repeats(pairs, at, name)) fail(`the attribute ${name} is written twice`)
  }
}

/** Whether an attribute before `at` has `name`, compared without ASCII case; an element has few attributes. */
function repeats(pairs: readonly OutputAttribute[], at: number, name: string): boolean {
  const folded = name.toLowerCase()
  for (let before = 0; before < at; before++) {
    const other = pairs[before]?.[0]
    if (other !== undefined && other.length === name.length && other.toLowerCase() === folded) return true
  }
  return false
}

function checkChildren(children: readonly OutputNode[] | undefined, depth: number, trustedRaw: boolean, optional: boolean): void {
  if (children === undefined) {
    if (optional) return
    fail('children are not a list')
  }
  if (!isList(children)) fail('children are not a list')
  for (const child of children) checkNode(child, depth + 1, trustedRaw)
}

function checkElement(node: ElementOutput, depth: number, trustedRaw: boolean): void {
  const name = node.name
  if (typeof name !== 'string') fail(`invalid element name ${String(name)}`)
  if (!CHECKED_ELEMENTS.has(name)) {
    if (!ELEMENT_NAME.test(name)) fail(`invalid element name ${name}`)
    if (REFUSED_ELEMENTS.has(name.toLowerCase())) fail(`the element ${name} is refused`)
    remember(CHECKED_ELEMENTS, name)
  }
  checkAttributes(node.attributes, name)
  const children = node.children
  if (children !== undefined && isList(children) && children.length > 0 && VOID_ELEMENTS.has(name.toLowerCase())) {
    fail(`the void element ${name} has children`)
  }
  checkChildren(children, depth, trustedRaw, true)
}

function checkContent(node: ContentOutput): void {
  if (typeof node.block !== 'boolean') fail('a content node has no boolean block')
  const depth = node.depth
  if (depth !== undefined && (typeof depth !== 'number' || !Number.isInteger(depth) || depth < 0)) fail('invalid content depth')
  if (!isList(node.nodes)) fail('the nodes of a content node are not a list')
  const role = node.block ? BLOCK_TYPES : INLINE_TYPES
  for (const child of node.nodes) {
    if (!isRecord(child) || typeof child.type !== 'string' || !role.has(child.type)) {
      fail(`a content node holds a node that is not ${node.block ? 'a block' : 'an inline'}`)
    }
  }
}

function checkNode(node: OutputNode, depth: number, trustedRaw: boolean): void {
  if (depth > MAX_OUTPUT_DEPTH) fail(`output nested deeper than ${MAX_OUTPUT_DEPTH}`)
  if (!isRecord(node)) fail('a value is not an output node')
  switch (node.type) {
    case 'element': return checkElement(node, depth, trustedRaw)
    case 'text':
      if (typeof node.value !== 'string') fail('a text node has no string value')
      return
    case 'fragment': return checkChildren(node.children, depth, trustedRaw, false)
    case 'content': return checkContent(node)
    case 'raw':
      if (typeof node.html !== 'string') fail('a raw node has no string html')
      if (!trustedRaw) fail('a raw node from a renderer registered without trustedRaw')
      return
    default: fail(`no output node type ${String(Reflect.get(node, 'type'))}`)
  }
}

/** C2-X-084: throws an OutputCheckError for output the host cannot write. */
export function checkOutput(output: OutputNode, trustedRaw: boolean): void {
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
  if (pairs === undefined) return ''
  let out = ''
  for (const [name, value] of pairs) {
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
function* blocksHtml(r: Render, { blocks: nodes, depth, relative }: ExtensionBlocks): ContentWriter<string> {
  const directive = r.directiveBody
  const indent = directive?.indent ?? ''
  if (directive && !relative) directive.indent = ''
  const previous = r.out
  const bidi = r.bidi
  const count = r.count
  r.bidi = true
  let html = ''
  try {
    for (const node of nodes) {
      r.out = ''
      yield* r.blockWriter(r, [node], depth)
      if (r.out === '') continue
      // carve-js#5637: no fixed indent cut; a raw HTML line is written at its own column (C2-H-134).
      html += (html === '' ? '' : '\n') + r.out.slice(1)
    }
    return html
  } finally {
    if (directive) directive.indent = indent
    r.out = previous
    r.bidi = bidi
    r.count = count
  }
}

function isInline(node: Node): node is Inline {
  return INLINE_TYPES.has(node.type)
}

type ContentResult = string | null | void
type BlockRequest = Exclude<ContentRequest, ExtensionContent>

/** Feed the inline slots back to the same writer until it requests a block or finishes. */
function* nextBlock(
  writer: ContentWriter<ContentResult>, input: string, failure: Error | undefined,
): Generator<ExtensionContent, IteratorResult<BlockRequest, ContentResult>, string> {
  let result = failure === undefined ? writer.next(input) : writer.throw(failure)
  while (!result.done) {
    if (!('content' in result.value)) return { done: false, value: result.value }
    let html: string
    try { html = yield result.value }
    catch (error) { result = writer.throw(error); continue }
    result = writer.next(html)
  }
  return result
}

function requestedWriter(r: Render, request: BlockRequest): ContentWriter<ContentResult> {
  return 'writer' in request ? request.writer : blocksHtml(r, request)
}

/** A host can put more registered renderers in a block. Keep their suspended writers off the JS stack. */
export function* resumeContent(r: Render, root: ContentWriter<ContentResult>): ExtensionWriter {
  const stack: ContentWriter<ContentResult>[] = []
  let writer = root
  let input = ''
  let failure: Error | undefined
  for (;;) {
    let result: IteratorResult<BlockRequest, ContentResult>
    try { result = yield* nextBlock(writer, input, failure) }
    catch (error) {
      const parent = stack.pop()
      if (parent === undefined) throw error
      writer = parent
      failure = error instanceof Error ? error : new Error(String(error))
      continue
    }
    failure = undefined
    if (!result.done) {
      stack.push(writer)
      writer = requestedWriter(r, result.value)
      input = ''
      continue
    }
    const parent = stack.pop()
    if (parent === undefined) return result.value ?? null
    writer = parent
    input = result.value ?? ''
  }
}

function* writeContent(r: Render, item: ContentOutput): ContentWriter<string> {
  r.extensions.hand(item.nodes)
  if (item.block) return yield { blocks: item.nodes, depth: item.depth ?? 0, relative: followsHostDepth(item) }
  const bidi = r.bidi
  r.bidi = true
  try { return yield { content: item.nodes.filter(isInline), inner: true } }
  finally { r.bidi = bidi }
}

/** C2-X-085: write output in order. Inline content resumes here after the core writer finishes its list. */
export function* serializeOutput(r: Render, output: OutputNode, context: OutputContext): ContentWriter<string> {
  const pending: (OutputNode | string)[] = [output]
  let out = ''
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (typeof item === 'string') { out += item; continue }
    switch (item.type) {
      case 'text': out += escapeText(item.value); break
      case 'raw': out += item.html; break
      case 'fragment': pushReversed(pending, item.children); break
      case 'content': out += yield* writeContent(r, item); break
      case 'element': {
        const folded = item.name.toLowerCase()
        const before = r.losses.entries.length
        out += `<${item.name}${writeAttributes(r, folded, item.attributes, context)}>`
        r.extensions.mark(r.losses.entries.slice(before))
        if (!VOID_ELEMENTS.has(folded)) {
          pending.push(`</${item.name}>`)
          if (item.children !== undefined) pushReversed(pending, item.children)
        }
      }
    }
  }
  return out
}
