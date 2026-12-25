// C2-M-122 to C2-M-124: the page pass of the `word` and `google-docs` adapters, which reads CSS page breaks as page breaks.
import { defaultTreeAdapter, html, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { asciiLower, attr, classList, content, has, isBlank, isComment, isElement } from './html-dom.ts'
import { treatment } from './html-elements.ts'
import { stylePieces, type StylePiece } from './html-css.ts'
import { isFootnoteSection } from './html-notes.ts'
import { replaceChildren } from './html-paste.ts'
import { sectionHeading } from './html-sections.ts'
import { snippetCarriers, TreeCopy, type PageReader } from './html-snippet-uses.ts'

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

const isSpace = (code: number): boolean => code === 32 || code === 9 || code === 10 || code === 12 || code === 13

/** Scans from both ends, since an anchored pattern is quadratic in a run of spaces inside the value. */
function trim(value: string): string {
  let start = 0
  let end = value.length
  while (start < end && isSpace(value.charCodeAt(start))) start++
  while (end > start && isSpace(value.charCodeAt(end - 1))) end--
  return value.slice(start, end)
}

function withoutImportant(value: string): string {
  if (!value.endsWith('important')) return value
  const mark = trim(value.slice(0, -'important'.length))
  return mark.endsWith('!') ? trim(mark.slice(0, -1)) : value
}

function declaration({ text: written, bare }: StylePiece): Declaration | string {
  const text = trim(written)
  const colon = bare.indexOf(':')
  const property = colon < 0 ? undefined : PROPERTIES.get(asciiLower(trim(bare.slice(0, colon))))
  if (property === undefined) return text
  const raw = asciiLower(trim(bare.slice(colon + 1)))
  const value = withoutImportant(raw)
  return { text, side: property[0], breaks: value === property[1], important: value !== raw }
}

/** C2-M-122: the breaks an element's `style` gives, and the declarations left; undefined when it gives none. */
function breaksOf(node: Html.Element): Breaks | undefined {
  const style = attr(node, 'style')
  if (style === undefined || !/break-/i.test(style) && !style.includes('/*')) return undefined
  const all = stylePieces(style).map(declaration).filter(item => item !== '')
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

/** C2-M-124: the break behind one element and the break in front of the next stand at the same place, so one is written. */
class FlowOutput {
  readonly nodes: Html.ChildNode[] = []
  /** The last node when it is the break behind an element: one this pass wrote, or an `<hr>` that became it. */
  private behind: { at: number, written: boolean } | undefined

  add(node: Html.ChildNode, side: Side | undefined, rule: Breaks | undefined): void {
    if (this.behind !== undefined && side === 'before') { this.behind = undefined; return }
    if (this.behind?.written && rule?.before) this.nodes.splice(this.behind.at, 1)
    this.nodes.push(node)
    if (isBlank(node) || isComment(node)) return
    const ends = side === 'after' || rule?.after === true
    this.behind = ends ? { at: this.nodes.length - 1, written: rule === undefined } : undefined
  }
}

/** Whether an element has content, or is empty (C2-M-124) with or without a page break in it. */
type Content = 'filled' | 'empty' | 'breaks'

class PagePass {
  private readonly contents = new Map<Html.Element, Content>()
  /** The breaks this pass wrote, by the side of the element they stand on. */
  private readonly sides = new Map<Html.ChildNode, Side>()
  /** The `<hr>` elements that became page breaks. */
  private readonly rules = new Map<Html.ChildNode, Breaks>()

  /** The elements that stand for a snippet use. */
  private readonly uses: ReadonlySet<Html.Element>

  constructor(uses: ReadonlySet<Html.Element>) { this.uses = uses }

  private contentOf(node: Html.Element): Content {
    const known = this.contents.get(node)
    if (known !== undefined) return known
    const result = this.readContent(node)
    this.contents.set(node, result)
    return result
  }

  private readContent(node: Html.Element): Content {
    if (has(node, 'id') || has(node, 'name') || this.uses.has(node)) return 'filled'
    if (node.tagName === 'br') return breaksOf(node) === undefined ? 'filled' : 'breaks'
    if (!isLayout(node)) return 'filled'
    const held = this.heldBy(node)
    return held === 'empty' && breaksOf(node) !== undefined ? 'breaks' : held
  }

  private heldBy(node: Html.Element): Content {
    let result: Content = 'empty'
    for (const child of content(node)) {
      if (isBlank(child) || isComment(child)) continue
      const inner = isElement(child) ? this.contentOf(child) : 'filled'
      if (inner === 'filled') return 'filled'
      if (inner === 'breaks') result = 'breaks'
    }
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
    const output = new FlowOutput()
    for (const child of parent.childNodes) {
      if (!isElement(child)) output.add(child, undefined, undefined)
      else for (const node of this.place(child)) output.add(node, this.sides.get(node), this.rules.get(node))
    }
    replaceChildren(parent, output.nodes)
  }

  /** What stands in the place of a child of a flow. */
  private place(node: Html.Element): Html.ChildNode[] {
    const held = this.contentOf(node)
    if (held === 'breaks') return this.leavings(node)
    const opening = node.tagName === 'section' ? content(node).find(child => !isBlank(child)) : undefined
    if (held === 'filled') this.enter(node)
    const lifted = opening !== undefined && this.liftBreak(node, opening)
    const breaks = PARTS.has(node.tagName) || treatment(node) === 'drop' ? undefined : breaksOf(node)
    if (breaks === undefined) return lifted ? [this.pageBreak('before'), node] : [node]
    takeOut(node, breaks.rest)
    if (lifted) breaks.before = true
    if (node.tagName !== 'hr') return this.around(breaks, [node])
    markRule(node)
    this.rules.set(node, breaks)
    return [node]
  }

  /** C2-M-123: takes the break in front of the first node out of a section that opens at a heading; it stands in front of the section. */
  private liftBreak(section: Html.Element, opening: Html.ChildNode): boolean {
    const nodes = content(section)
    const rule = nodes[nodes.indexOf(opening) - 1]
    if (rule === undefined || this.sides.get(rule) !== 'before') return false
    replaceChildren(section, nodes.filter(node => node !== rule))
    if (sectionHeading(section) !== undefined && !isFootnoteSection(section)) return true
    replaceChildren(section, nodes)
    return false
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
    if (node.tagName === 'div' && (attr(node, 'role') === 'heading' || has(node, 'data-carve-line-block'))) return false
    return FLOW.has(node.tagName) || treatment(node) === 'div'
  }
}

function declaresBreak(roots: Html.ParentNode): boolean {
  const pending = [...roots.childNodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (!isElement(node)) continue
    if (breaksOf(node) !== undefined) return true
    for (const child of content(node)) pending.push(child)
  }
  return false
}

/** Only the reader knows which carrier of a repeated ordinal it comes to first, so it reads a copy with its breaks. */
function acceptedUses(roots: Html.Document | Html.DocumentFragment, reader: PageReader): Set<Html.Element> {
  const copy = new TreeCopy(roots)
  new PagePass(snippetCarriers(copy.roots, reader.leaves).fitting).flow(copy.roots)
  reader.finish(copy.roots)
  return copy.originalsOf(reader.accepted(copy.roots))
}

export function pageBreaks(roots: Html.Document | Html.DocumentFragment, reader: PageReader): void {
  if (!declaresBreak(roots)) return
  const { fitting, repeats } = snippetCarriers(roots, reader.leaves)
  new PagePass(repeats ? acceptedUses(roots, reader) : fitting).flow(roots)
}
