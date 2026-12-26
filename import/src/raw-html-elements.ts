// The elements of raw HTML whose ids and URLs an import checks.
import { defaultTreeAdapter, html, Parser, type DefaultTreeAdapterMap, type DefaultTreeAdapterTypes as Html, type Token } from 'parse5'
import { MAX_TREE_DEPTH } from '../../src/ast-validate-schema.ts'
import { ManyAttributesTokenizer } from './html-tokenizer.ts'

export type RawHtmlElement = Pick<Html.Element, 'tagName' | 'attrs'>

/** How many of the innermost elements stay open when the outer ones are dropped. */
const KEPT = 64
/** The number of open elements at which outer ones are dropped again. */
const SIZE = 192

const KEPT_HTML: ReadonlySet<string> = new Set([
  'template', 'select', 'table', 'caption', 'colgroup', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
])

/**
 * parse5 walks its open elements for each block start tag, so deep nesting costs quadratic time. Only the elements
 * count here and not their tree, so past `MAX_TREE_DEPTH` open elements this parser drops the outer ones. It keeps
 * those that decide how a later tag is read: templates, tables, and where SVG or MathML starts or ends.
 */
class ElementReader extends Parser<DefaultTreeAdapterMap> {
  /** The elements in the order of their start tags, once outer ones were dropped. */
  private readonly found: RawHtmlElement[] = []
  private isDeep = false
  /** The index of the first open element that can be dropped. */
  private bottom = 1

  constructor(...args: ConstructorParameters<typeof Parser<DefaultTreeAdapterMap>>) {
    super(...args)
    this.tokenizer = new ManyAttributesTokenizer(this)
  }

  override onStartTag(token: Token.TagToken): void {
    const { stackTop } = this.openElements
    this.bottom = Math.min(this.bottom, stackTop + 1)
    if (stackTop + 1 - this.bottom > (this.isDeep ? SIZE : MAX_TREE_DEPTH)) this.dropOuter()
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
    const { items, tagIDs, stackTop } = this.openElements
    const dropped = new Set<Html.ParentNode>()
    // The root or what was kept last, then the elements to look at.
    const open = items.slice(this.bottom - 1, stackTop + 1)
    let to = this.bottom
    for (let from = 1; from < open.length; from++) {
      const item = open[from]!
      if (from < open.length - KEPT && !isKeptHtml(item) && !isForeignBoundary(open, from)) {
        dropped.add(item)
        continue
      }
      // The tree is not read any more; without these links it does not outlive the open elements.
      item.childNodes = []
      if ('parentNode' in item) item.parentNode = null
      items[to] = item
      tagIDs[to] = tagIDs[this.bottom - 1 + from]!
      to++
    }
    this.openElements.stackTop = to - 1
    this.bottom = to - KEPT
    const formatting = this.activeFormattingElements
    formatting.entries = formatting.entries.filter((entry) => !('element' in entry && dropped.has(entry.element)))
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
