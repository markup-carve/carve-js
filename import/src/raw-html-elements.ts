// The elements of raw HTML whose ids and URLs an import checks.
import { defaultTreeAdapter, html, type DefaultTreeAdapterMap, type DefaultTreeAdapterTypes as Html, type Token } from 'parse5'
import { MAX_TREE_DEPTH } from '../../src/ast-validate-schema.ts'
import type { StackClass } from './html-open-elements.ts'
import { SelectParser } from './html-parser.ts'

export type RawHtmlElement = Pick<Html.Element, 'tagName' | 'attrs'>

/** How many of the innermost elements stay open when the outer ones are dropped. */
const KEPT = 64
/** The number of open elements at which outer ones are dropped again. */
const SIZE = 192

const KEPT_HTML: ReadonlySet<string> = new Set([
  'template', 'select', 'table', 'caption', 'colgroup', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
])

/**
 * parse5 opens the formatting elements again in each paragraph, so their number costs quadratic time. Only the elements
 * count here and not their tree, so past `MAX_TREE_DEPTH` open elements this parser drops the outer ones. It keeps
 * those that decide how a later tag is read: templates, tables, and where SVG or MathML starts or ends.
 */
class ElementReader extends SelectParser {
  /** The elements in the order of their start tags, once outer ones were dropped. */
  private readonly found: RawHtmlElement[] = []
  private isDeep = false
  /** How many of the outermost open elements stay open, the root included. */
  private settled = 1

  override onStartTag(token: Token.TagToken): void {
    const { depth } = this.openElements
    this.settled = Math.min(this.settled, depth)
    if (depth - this.settled > (this.isDeep ? SIZE : MAX_TREE_DEPTH)) this.dropOuter()
    super.onStartTag(token)
  }

  override _appendElement(token: Token.TagToken, namespaceURI: html.NS): void {
    this.record(token)
    super._appendElement(token, namespaceURI)
  }

  override _insertElement(token: Token.TagToken, namespaceURI: html.NS): void {
    this.record(token)
    super._insertElement(token, namespaceURI)
  }

  override _insertTemplate(token: Token.TagToken): void {
    this.record(token)
    super._insertTemplate(token)
  }

  private record(token: Token.TagToken): void {
    if (this.isDeep && token.attrs.length > 0 && this.openElements.tmplCount === 0) this.found.push(token)
  }

  private dropOuter(): void {
    if (!this.isDeep) this.readTree()
    this.isDeep = true
    const stack = this.openElements
    // The slots of the root or what was kept last, then of the elements to look at.
    const slots: number[] = []
    for (let slot = stack.stackTop, left = stack.depth - this.settled; left >= 0; left--) {
      slots.push(slot)
      slot = stack.slotBelow(slot)
    }
    slots.reverse()
    const open = slots.map((slot) => stack.items[slot]!)
    for (let at = 1; at < open.length; at++) {
      const item = open[at]!
      if (at < open.length - KEPT && defaultTreeAdapter.isElementNode(item) && !isKeptHtml(item) && !isForeignBoundary(open, at)) {
        this.close(item, slots[at]!)
        continue
      }
      // The tree is not read any more; without these links it does not outlive the open elements.
      item.childNodes = []
      if ('parentNode' in item) item.parentNode = null
    }
    this.settled = stack.depth - KEPT
    if (stack.stackTop > 2 * stack.depth) this.compact()
  }

  /** An element that leaves the middle of the stack leaves an empty slot; a new stack has none. */
  private compact(): void {
    const { items, tagIDs, stackTop } = this.openElements
    const Stack = this.openElements.constructor as StackClass
    this.openElements = new Stack(this.document, defaultTreeAdapter, this)
    for (let slot = 0; slot <= stackTop; slot++) {
      const item = items[slot]
      if (item && defaultTreeAdapter.isElementNode(item)) this.openElements.push(item, tagIDs[slot]!)
    }
  }

  private close(element: Html.Element, slot: number): void {
    const formatting = this.activeFormattingElements
    const entry = formatting.getElementEntry(element)
    if (entry) {
      // `removeEntry` takes an emptied group out of the index of the last marker, but this entry can stand before that.
      entry.ark?.entries.splice(entry.ark.entries.indexOf(entry), 1)
      entry.ark = null
      formatting.removeEntry(entry)
    }
    this.openElements.removeAt(slot)
  }

  private readTree(): void {
    const root = defaultTreeAdapter.getFirstChild(this.document)
    const pending: Html.ParentNode[] = root !== null && 'childNodes' in root ? [root] : []
    for (let node = pending.pop(); node; node = pending.pop()) {
      for (const child of node.childNodes) {
        if (!defaultTreeAdapter.isElementNode(child)) continue
        if (child.attrs.length > 0) this.found.push(child)
        pending.push(child)
      }
    }
  }

  elements(): RawHtmlElement[] {
    if (!this.isDeep) this.readTree()
    return this.found
  }
}

function isHtml(node: Html.ParentNode | undefined): boolean {
  return node === undefined || !('tagName' in node) || node.namespaceURI === html.NS.HTML
}

function isKeptHtml(node: Html.ParentNode): boolean {
  return 'tagName' in node && KEPT_HTML.has(node.tagName) && isHtml(node)
}

/** Whether HTML and SVG or MathML meet at this element of the stack. */
function isForeignBoundary(open: readonly Html.ParentNode[], at: number): boolean {
  const here = isHtml(open[at])
  return here !== isHtml(open[at - 1]) || here !== isHtml(open[at + 1])
}

/** The elements of an HTML fragment that have attributes, without the content of a template. */
export function rawHtmlElements(source: string): RawHtmlElement[] {
  // Without a context element parse5 takes `template`, which keeps a table part outside a table.
  const parser = ElementReader.getFragmentParser<DefaultTreeAdapterMap>(null) as ElementReader
  parser.tokenizer.write(source, true)
  return parser.elements()
}
