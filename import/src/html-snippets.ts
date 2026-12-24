// C2-H-215 to C2-H-217: the snippet carriers of a `roundtrip` render, read back as snippet uses.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import { type Block, type Inline } from '../../src/index.ts'
import { isSnippetName } from '../../src/snippets.ts'
import { attr, content, has, ignoredCarrier, isElement, report, type HtmlContext } from './html-dom.ts'
import { isBlockElement, treatment } from './html-elements.ts'

const VALUE = /^([1-9][0-9]*):(inline|block):\$(.+)$/u

/** Block elements that hold inline content. */
const INLINE_SLOTS: ReadonlySet<string> = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dt', 'summary', 'legend'])

interface Carrier { n: string, mode: 'inline' | 'block', name: string }

function parse(value: string): Carrier | undefined {
  const match = VALUE.exec(value)
  if (match === null || !isSnippetName(match[3]!)) return undefined
  return { n: match[1]!, mode: match[2] as 'inline' | 'block', name: match[3]! }
}

/** C2-H-217: the scope carrier beside an accepted carrier reports the lost include, once per element. */
export function snippetScope(node: Html.Element, context: HtmlContext): void {
  const scope = attr(node, 'data-carve-snippet-scope')
  if (scope === undefined) return
  if (scope !== 'include') return ignoredCarrier(context, node, 'data-carve-snippet-scope', 'the value is not include')
  report(context, node, 'snippet-scope-loss', 'The snippet came from an included file; its definition reads back into this document')
}

/**
 * C2-H-186: the use an element with `data-carve-snippet` stands for, in a slot of `mode`, or undefined where the carrier
 * is not read. Its content is generated and not read.
 */
function accepted(node: Html.Element, context: HtmlContext, mode: 'inline' | 'block'): Carrier | undefined {
  const value = attr(node, 'data-carve-snippet')
  if (value === undefined) return undefined
  const carrier = parse(value)
  const ordinals = context.snippetOrdinals ??= new Set()
  let fault: string | undefined
  if (carrier === undefined) fault = 'the value is not N:MODE:$NAME'
  else if (carrier.mode !== mode) fault =
    `the mode ${carrier.mode} does not match a slot of ${mode === 'inline' ? 'inline content' : 'blocks'}`
  else if (ordinals.has(carrier.n)) fault = 'another carrier holds the same ordinal'
  if (fault !== undefined) {
    ignoredCarrier(context, node, 'data-carve-snippet', fault)
    if (has(node, 'data-carve-snippet-scope')) ignoredCarrier(context, node, 'data-carve-snippet-scope', 'no snippet carrier is read here')
    return undefined
  }
  ordinals.add(carrier!.n)
  snippetScope(node, context)
  return carrier
}

/** The ordinal and mode of a well-formed carrier, without the reports and the ordinal claim of `accepted`. */
export function carrierOrdinal(node: Html.Element): { n: string, mode: 'inline' | 'block' } | undefined {
  const value = attr(node, 'data-carve-snippet')
  return value === undefined ? undefined : parse(value)
}

/** Whether the content of an element is read as text, kept as raw HTML or dropped; in inline content a `<pre>` is a span. */
function readsNoElements(node: Html.Element, inline: boolean): boolean {
  return node.tagName === 'pre' && !inline || node.tagName === 'code' || node.tagName === 'math'
    || treatment(node) === 'raw' || treatment(node) === 'drop'
}

/**
 * The elements an import reads as a snippet use where they stand; of two with one ordinal, the first in the document.
 * `leaves` names the paragraphs that a later pass turns into something else.
 */
export function snippetUses(roots: Html.ParentNode, leaves: (node: Html.Element) => boolean): Set<Html.Element> {
  const uses = new Set<Html.Element>()
  const ordinals = new Set<string>()
  const pending: Array<{ node: Html.Element, inline: boolean }> = []
  const push = (nodes: readonly Html.ChildNode[], inline: boolean): void => {
    for (let at = nodes.length - 1; at >= 0; at--) {
      const node = nodes[at]
      if (node !== undefined && isElement(node)) pending.push({ node, inline })
    }
  }
  push(roots.childNodes, false)
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node, inline } = next
    const carrier = carrierOrdinal(node)
    const isRead = carrier !== undefined && !ordinals.has(carrier.n)
      && (carrier.mode === 'block' ? node.tagName === 'p' && !leaves(node) : !isBlockElement(node))
    if (isRead) {
      ordinals.add(carrier.n)
      uses.add(node)
    } else if (!readsNoElements(node, inline)) {
      push(content(node), inline || !isBlockElement(node) || INLINE_SLOTS.has(node.tagName))
    }
  }
  return uses
}

export function inlineSnippet(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  if (!has(node, 'data-carve-snippet')) return undefined
  const carrier = accepted(node, context, 'inline')
  return carrier === undefined ? undefined : [{ type: 'snippet_use', name: carrier.name, mode: 'inline' }]
}

export function blockSnippet(node: Html.Element, context: HtmlContext): Block[] | undefined {
  if (!has(node, 'data-carve-snippet')) return undefined
  if (node.tagName !== 'p') {
    ignoredCarrier(context, node, 'data-carve-snippet', 'a block use is read only from a paragraph')
    return undefined
  }
  const carrier = accepted(node, context, 'block')
  return carrier === undefined ? undefined : [{ type: 'snippet_use', name: carrier.name, mode: 'block' }]
}

/** C2-H-217: a note reference whose `data-carve-snippet-mark` names an accepted use is dropped. */
export function droppedMark(node: Html.Element, context: HtmlContext): boolean {
  const mark = attr(node, 'data-carve-snippet-mark')
  if (mark === undefined) return false
  if (context.snippetOrdinals?.has(mark) === true) return true
  ignoredCarrier(context, node, 'data-carve-snippet-mark', 'the value is no ordinal of a snippet use')
  return false
}
