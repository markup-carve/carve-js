// C2-M-122 to C2-M-124: the page pass of the `word` and `google-docs` adapters, which reads CSS page breaks as page breaks.
import { defaultTreeAdapter, html, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { attr, classList, content, has, isBlank, isComment, isElement } from './html-dom.ts'
import { treatment } from './html-elements.ts'
import { declarationParts, replaceChildren } from './html-paste.ts'

type Side = 'before' | 'after'
interface Declaration { text: string, side: Side, breaks: boolean, important: boolean }
interface Breaks { before: boolean, after: boolean, rest: string[] }

/** The value that forces a page break, by property. */
const PROPERTIES: ReadonlyMap<string, readonly [Side, string]> = new Map([
  ['page-break-before', ['before', 'always']], ['break-before', ['before', 'page']],
  ['page-break-after', ['after', 'always']], ['break-after', ['after', 'page']],
])
/** Read as a part of their parent, so no thematic break stands beside them. */
const PARTS: ReadonlySet<string> = new Set(['li', 'dt', 'dd', 'caption', 'figcaption', 'summary', 'legend', 'html', 'body', 'head'])
const FLOW: ReadonlySet<string> = new Set(['html', 'body', 'div', 'section', 'aside', 'blockquote', 'li', 'dd'])
const LISTS: ReadonlySet<string> = new Set(['ul', 'ol', 'menu', 'dl'])
const LAYOUT: ReadonlySet<string> = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'section', 'aside', 'span', 'b',
  'strong', 'i', 'em', 'u'])

const trim = (value: string): string => value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')

function declaration(part: string): Declaration | string {
  const text = trim(part)
  const colon = text.indexOf(':')
  const property = colon < 0 ? undefined : PROPERTIES.get(trim(text.slice(0, colon)).toLowerCase())
  if (property === undefined) return text
  const raw = trim(text.slice(colon + 1)).toLowerCase()
  const value = raw.replace(/[\t\n\f\r ]*![\t\n\f\r ]*important$/, '')
  return { text, side: property[0], breaks: value === property[1], important: value !== raw }
}

/** C2-M-122: the breaks an element's `style` gives, and the declarations left; undefined when it gives none. */
function breaksOf(node: Html.Element): Breaks | undefined {
  const style = attr(node, 'style')
  if (style === undefined || !/break-/i.test(style)) return undefined
  const all = declarationParts(style).map(declaration).filter(item => item !== '')
  const gives = (side: Side): boolean => {
    const own = all.filter((item): item is Declaration => typeof item !== 'string' && item.side === side)
    return (own.filter(item => item.important).at(-1) ?? own.at(-1))?.breaks === true
  }
  const breaks = { before: gives('before'), after: gives('after') }
  if (!breaks.before && !breaks.after) return undefined
  const rest = all.flatMap(item => typeof item === 'string' ? [item] : breaks[item.side] ? [] : [item.text])
  return { ...breaks, rest }
}

function takeOut(node: Html.Element, rest: string[]): void {
  node.attrs = node.attrs.flatMap(entry => entry.name !== 'style' ? [entry]
    : rest.length === 0 ? [] : [{ name: 'style', value: rest.join('; ') }])
}

function markRule(node: Html.Element): void {
  const names = classList(node)
  if (names.includes('page-break')) return
  node.attrs = [...node.attrs.filter(entry => entry.name !== 'class'), { name: 'class', value: [...names, 'page-break'].join(' ') }]
}

function isLayout(node: Html.Element): boolean {
  return LAYOUT.has(node.tagName) || treatment(node) === 'div' || treatment(node) === 'span'
}

class PagePass {
  private readonly empty = new Map<Html.Element, boolean>()
  /** The breaks this pass wrote, by the side of the element they stand on. */
  private readonly sides = new Map<Html.ChildNode, Side>()

  /** C2-M-124: an element with nothing but whitespace, comments and page breaks, which no link can name. */
  private isEmpty(node: Html.Element): boolean {
    const known = this.empty.get(node)
    if (known !== undefined) return known
    const result = !has(node, 'id') && !has(node, 'name') && (node.tagName === 'br' ? breaksOf(node) !== undefined
      : isLayout(node) && content(node).every(child => isBlank(child) || isComment(child) || isElement(child) && this.isEmpty(child)))
    this.empty.set(node, result)
    return result
  }

  private pageBreak(side: Side): Html.Element {
    const node = defaultTreeAdapter.createElement('hr', html.NS.HTML, [{ name: 'class', value: 'page-break' }])
    this.sides.set(node, side)
    return node
  }

  private around(breaks: Breaks | undefined, inner: Html.ChildNode[]): Html.ChildNode[] {
    return [...(breaks?.before ? [this.pageBreak('before')] : []), ...inner, ...(breaks?.after ? [this.pageBreak('after')] : [])]
  }

  /** The breaks and comments an empty element leaves in its place. */
  private leavings(node: Html.Element): Html.ChildNode[] {
    return this.around(breaksOf(node),
      content(node).flatMap(child => isElement(child) ? this.leavings(child) : isComment(child) ? [child] : []))
  }

  flow(parent: Html.ParentNode): void {
    const output: Html.ChildNode[] = []
    let previous: Side | undefined
    for (const child of parent.childNodes) {
      for (const node of isElement(child) ? this.place(child) : [child]) {
        const side = this.sides.get(node)
        // The break behind one element and the break in front of the next stand at the same place.
        if (side === 'before' && previous === 'after') { previous = undefined; continue }
        if (!isBlank(node) && !isComment(node)) previous = side
        output.push(node)
      }
    }
    replaceChildren(parent, output)
  }

  /** What stands in the place of a child of a flow. */
  private place(node: Html.Element): Html.ChildNode[] {
    if (this.isEmpty(node)) {
      const nodes = this.leavings(node)
      if (nodes.some(item => this.sides.has(item))) return nodes
    }
    this.enter(node)
    const breaks = PARTS.has(node.tagName) || treatment(node) === 'drop' ? undefined : breaksOf(node)
    if (breaks === undefined) return [node]
    takeOut(node, breaks.rest)
    if (node.tagName !== 'hr') return this.around(breaks, [node])
    markRule(node)
    return [node]
  }

  /** C2-M-123: the flows below a child of a flow. */
  private enter(node: Html.Element): void {
    if (LISTS.has(node.tagName)) {
      for (const child of content(node)) if (isElement(child)) this.item(node, child)
    } else if (this.isFlow(node)) this.flow(node)
  }

  private item(list: Html.Element, node: Html.Element): void {
    if (node.tagName === (list.tagName === 'dl' ? 'dd' : 'li')) this.flow(node)
    else if (list.tagName === 'dl' && node.tagName === 'div') {
      for (const child of content(node)) if (isElement(child) && child.tagName === 'dd') this.flow(child)
    }
  }

  private isFlow(node: Html.Element): boolean {
    if (attr(node, 'role') === 'heading' || has(node, 'data-carve-line-block')) return false
    return FLOW.has(node.tagName) || treatment(node) === 'div'
  }
}

export function pageBreaks(roots: Html.ParentNode): void {
  new PagePass().flow(roots)
}
