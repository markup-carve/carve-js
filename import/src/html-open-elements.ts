// The stack of open elements of `html-parser.ts`: parse5's, with the current scopes and without its repeated walks.
import { defaultTreeAdapter, html, type DefaultTreeAdapterMap, type DefaultTreeAdapterTypes as Html, type Parser } from 'parse5'

const $ = html.TAG_ID

export type Stack = Parser<DefaultTreeAdapterMap>['openElements']
type Tags = ReadonlySet<html.TAG_ID>
type Target = html.TAG_ID | Tags

// The current default scope adds `select` to the elements parse5 stops at.
const SCOPE: Tags = new Set([$.APPLET, $.CAPTION, $.HTML, $.MARQUEE, $.OBJECT, $.SELECT, $.TABLE, $.TD, $.TEMPLATE, $.TH])
const LIST_SCOPE: Tags = new Set([...SCOPE, $.OL, $.UL])
const BUTTON_SCOPE: Tags = new Set([...SCOPE, $.BUTTON])
const TABLE_SCOPE: Tags = new Set([$.HTML, $.TABLE])
const MATHML_SCOPE: Tags = new Set([$.ANNOTATION_XML, $.MI, $.MN, $.MO, $.MS, $.MTEXT])
const SVG_SCOPE: Tags = new Set([$.DESC, $.FOREIGN_OBJECT, $.TITLE])
/** The elements at which the reset of the insertion mode stops. */
const MODE_TAGS: Tags = new Set([$.BODY, $.CAPTION, $.COLGROUP, $.FRAMESET, $.HEAD, $.HTML, $.TABLE, $.TBODY, $.TD, $.TEMPLATE, $.TFOOT,
  $.TH, $.THEAD, $.TR])
const HEADINGS: Tags = new Set([$.H1, $.H2, $.H3, $.H4, $.H5, $.H6])

/** Whether a scope ends at this SVG or MathML element. */
export function foreignBoundary(namespace: html.NS, tag: html.TAG_ID): boolean {
  if (namespace === html.NS.SVG) return SVG_SCOPE.has(tag)
  return namespace === html.NS.MATHML && MATHML_SCOPE.has(tag)
}

/** The answer at an open element, from its place in the stack and the answer at the element below it. */
type Step<T> = (below: T, element: Html.Element, tag: html.TAG_ID, at: number) => T

/** What a walk down the stack finds from each open element on, so that no walk repeats an earlier one. */
class StackWalk<T> {
  private readonly bottom: T
  private readonly step: Step<T>
  private readonly forget: ((item: Html.ParentNode) => void) | undefined
  /** The open elements that have an answer, bottom to top. */
  private readonly items: Html.ParentNode[] = []
  private readonly found: T[] = []

  /** `forget` gets each element whose answer is dropped. */
  constructor(bottom: T, step: Step<T>, forget?: (item: Html.ParentNode) => void) {
    this.bottom = bottom
    this.step = step
    this.forget = forget
  }

  /** Forgets the answers from the stack index `at` on. */
  cut(at: number): void {
    if (this.items.length <= at) return
    if (this.forget !== undefined) this.items.slice(at).forEach(this.forget)
    this.items.length = at
    this.found.length = at
  }

  /**
   * The answer at the top of the stack. An element is only pushed on and popped off the top between two cuts, so what
   * lies below one that is still in its place did not change.
   */
  read(stack: Stack): T {
    this.cut(stack.stackTop + 1)
    let at = this.items.length
    while (at > 0 && this.items[at - 1] !== stack.items[at - 1]) at--
    this.cut(at)
    let found = at === 0 ? this.bottom : this.found[at - 1]!
    for (; at <= stack.stackTop; at++) {
      const item = stack.items[at]!
      found = this.step(found, item as Html.Element, stack.tagIDs[at]!, at)
      this.items.push(item)
      this.found.push(found)
    }
    return found
  }
}

/** Whether `target` is in `scope`: the walk goes on past an element that is neither. */
function scopeStep(target: Target, scope: Tags): Step<boolean> {
  return (below, element, tag) => {
    const namespace = defaultTreeAdapter.getNamespaceURI(element)
    if (namespace !== html.NS.HTML) return scope !== TABLE_SCOPE && foreignBoundary(namespace, tag) ? false : below
    if (typeof target === 'number' ? tag === target : target.has(tag)) return true
    return scope.has(tag) ? false : below
  }
}

/** The tag name of an SVG or MathML element, or undefined for any other node. */
function foreignName(node: Html.ParentNode): string | undefined {
  return 'tagName' in node && node.namespaceURI !== html.NS.HTML ? node.tagName : undefined
}

interface ForeignPlace { at: number, tagName: string }

/** The stack of `html-parser.ts`. */
export interface OpenElements extends Stack {
  /** The index of the open element that decides the insertion mode, 0 where only the root does. A select decides none. */
  modeIndex(): number
  /** The index of the innermost open HTML element. */
  htmlIndex(): number
  /** The innermost SVG or MathML element above that one which an end tag `name` closes. */
  foreignElement(name: string): ForeignPlace | undefined
  /** Notes that `element` left the stack. */
  closed(element: Html.ParentNode): void
}

type StackClass = new (document: Html.ParentNode, adapter: typeof defaultTreeAdapter, handler: Parser<DefaultTreeAdapterMap>) => Stack
type OpenElementsClass = new (...args: ConstructorParameters<StackClass>) => OpenElements
let stackClass: OpenElementsClass | undefined

/** Built once from the class of `base`, which parse5 does not export. */
export function openElementsClass(base: Stack): OpenElementsClass {
  if (stackClass !== undefined) return stackClass
  const Base = base.constructor as StackClass
  stackClass = class extends Base {
    private readonly walks = new Map<Tags, Map<Target, StackWalk<boolean>>>()
    private readonly modes = new StackWalk(0, (below, _element, tag, at) => MODE_TAGS.has(tag) ? at : below)
    /** The places of the open SVG and MathML elements by lowercase name, up to where `htmls` was read. */
    private readonly foreign = new Map<string, ForeignPlace[]>()
    private readonly htmls = new StackWalk(0, (below, element, _tag, at) => {
      const tagName = foreignName(element)
      if (tagName === undefined) return at
      const places = this.foreign.get(tagName.toLowerCase())
      if (places === undefined) this.foreign.set(tagName.toLowerCase(), [{ at, tagName }])
      else places.push({ at, tagName })
      return below
    }, (item) => this.foreign.get(foreignName(item)?.toLowerCase() ?? '')?.pop())
    /** Where `contains` found an element last. Each start tag and text asks that for the last formatting element. */
    private readonly places = new WeakMap<Html.Element, number>()
    private readonly gone = new WeakSet<Html.ParentNode>()

    private inScope(target: Target, scope: Tags): boolean {
      let targets = this.walks.get(scope)
      if (targets === undefined) this.walks.set(scope, targets = new Map<Target, StackWalk<boolean>>())
      let walk = targets.get(target)
      if (walk === undefined) targets.set(target, walk = new StackWalk(true, scopeStep(target, scope)))
      return walk.read(this)
    }

    /** The stack changes at the place of `element`, which need not be the top. */
    private cutWalks(element: Html.Element): void {
      const at = Math.max(this.items.lastIndexOf(element, this.stackTop), 0)
      for (const targets of this.walks.values()) for (const walk of targets.values()) walk.cut(at)
      this.modes.cut(at)
      this.htmls.cut(at)
    }

    modeIndex(): number {
      return this.modes.read(this)
    }

    htmlIndex(): number {
      return this.htmls.read(this)
    }

    foreignElement(name: string): ForeignPlace | undefined {
      const below = this.htmlIndex()
      const place = this.foreign.get(name)?.at(-1)
      return place !== undefined && place.at > below ? place : undefined
    }

    closed(element: Html.ParentNode): void {
      this.gone.add(element)
    }

    override push(element: Html.Element, tag: html.TAG_ID): void {
      this.gone.delete(element)
      super.push(element, tag)
    }

    override replace(oldElement: Html.Element, newElement: Html.Element): void {
      this.gone.delete(newElement)
      this.cutWalks(oldElement)
      super.replace(oldElement, newElement)
    }

    override insertAfter(reference: Html.Element, element: Html.Element, tag: html.TAG_ID): void {
      this.gone.delete(element)
      this.cutWalks(reference)
      super.insertAfter(reference, element, tag)
    }

    override remove(element: Html.Element): void {
      this.cutWalks(element)
      super.remove(element)
    }

    override contains(element: Html.Element): boolean {
      if (this.gone.has(element)) return false
      const place = this.places.get(element)
      if (place !== undefined && place <= this.stackTop && this.items[place] === element) return true
      const at = this.items.lastIndexOf(element, this.stackTop)
      if (at >= 0) this.places.set(element, at)
      return at >= 0
    }

    override hasInScope(tag: html.TAG_ID): boolean {
      return this.inScope(tag, SCOPE)
    }

    override hasInListItemScope(tag: html.TAG_ID): boolean {
      return this.inScope(tag, LIST_SCOPE)
    }

    override hasInButtonScope(tag: html.TAG_ID): boolean {
      return this.inScope(tag, BUTTON_SCOPE)
    }

    override hasInTableScope(tag: html.TAG_ID): boolean {
      return this.inScope(tag, TABLE_SCOPE)
    }

    override hasNumberedHeaderInScope(): boolean {
      return this.inScope(HEADINGS, SCOPE)
    }
  }
  return stackClass
}
