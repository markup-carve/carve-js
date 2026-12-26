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
const MATHML_SCOPE: Tags = new Set([$.ANNOTATION_XML, $.MI, $.MN, $.MO, $.MS, $.MTEXT])
const SVG_SCOPE: Tags = new Set([$.DESC, $.FOREIGN_OBJECT, $.TITLE])
const HEADINGS: Tags = new Set([$.H1, $.H2, $.H3, $.H4, $.H5, $.H6])

function foreignBoundary(namespace: html.NS, tag: html.TAG_ID): boolean {
  if (namespace === html.NS.SVG) return SVG_SCOPE.has(tag)
  return namespace === html.NS.MATHML && MATHML_SCOPE.has(tag)
}

/** What the scope walk for one target finds from each open element on, so that no walk repeats an earlier one. */
class ScopeWalk {
  private readonly target: Target
  private readonly scope: Tags
  /** The open elements that have an answer, bottom to top. */
  private readonly items: Html.ParentNode[] = []
  private readonly found: boolean[] = []

  constructor(target: Target, scope: Tags) {
    this.target = target
    this.scope = scope
  }

  /** Forgets the answers from the stack index `at` on. */
  cut(at: number): void {
    if (this.items.length <= at) return
    this.items.length = at
    this.found.length = at
  }

  /**
   * Whether the target is in scope. An element is only pushed on and popped off the top between two cuts, so what
   * lies below one that is still in its place did not change.
   */
  inScope(stack: Stack): boolean {
    this.cut(stack.stackTop + 1)
    let at = this.items.length
    while (at > 0 && this.items[at - 1] !== stack.items[at - 1]) at--
    this.cut(at)
    let found = at === 0 || this.found[at - 1]!
    for (; at <= stack.stackTop; at++) {
      const item = stack.items[at]!
      found = this.endsAt(item as Html.Element, stack.tagIDs[at]!) ?? found
      this.items.push(item)
      this.found.push(found)
    }
    return found
  }

  /** The answer of a walk that ends at this element; undefined when it goes on. */
  private endsAt(element: Html.Element, tag: html.TAG_ID): boolean | undefined {
    const namespace = defaultTreeAdapter.getNamespaceURI(element)
    if (namespace !== html.NS.HTML) return foreignBoundary(namespace, tag) ? false : undefined
    if (typeof this.target === 'number' ? tag === this.target : this.target.has(tag)) return true
    return this.scope.has(tag) ? false : undefined
  }
}

type StackClass = new (document: Html.ParentNode, adapter: typeof defaultTreeAdapter, handler: Parser<DefaultTreeAdapterMap>) => Stack
let stackClass: StackClass | undefined

/** Built once from the class of `base`, which parse5 does not export. */
export function openElementsClass(base: Stack): StackClass {
  if (stackClass !== undefined) return stackClass
  const Base = base.constructor as StackClass
  stackClass = class extends Base {
    private readonly walks = new Map<Tags, Map<Target, ScopeWalk>>()
    /** Where `contains` found an element last. Each start tag and text asks that for the last formatting element. */
    private readonly places = new WeakMap<Html.Element, number>()

    private inScope(target: Target, scope: Tags): boolean {
      let targets = this.walks.get(scope)
      if (targets === undefined) this.walks.set(scope, targets = new Map<Target, ScopeWalk>())
      let walk = targets.get(target)
      if (walk === undefined) targets.set(target, walk = new ScopeWalk(target, scope))
      return walk.inScope(this)
    }

    /** The stack changes at the place of `element`, which need not be the top. */
    private cutWalks(element: Html.Element): void {
      const at = Math.max(this.items.lastIndexOf(element, this.stackTop), 0)
      for (const targets of this.walks.values()) for (const walk of targets.values()) walk.cut(at)
    }

    override replace(oldElement: Html.Element, newElement: Html.Element): void {
      this.cutWalks(oldElement)
      super.replace(oldElement, newElement)
    }

    override insertAfter(reference: Html.Element, element: Html.Element, tag: html.TAG_ID): void {
      this.cutWalks(reference)
      super.insertAfter(reference, element, tag)
    }

    override remove(element: Html.Element): void {
      this.cutWalks(element)
      super.remove(element)
    }

    override contains(element: Html.Element): boolean {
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

    override hasNumberedHeaderInScope(): boolean {
      return this.inScope(HEADINGS, SCOPE)
    }
  }
  return stackClass
}
