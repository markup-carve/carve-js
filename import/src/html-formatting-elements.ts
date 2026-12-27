// The list of active formatting elements of `html-parser.ts`: parse5's, with the entries behind a marker set aside.
import { type DefaultTreeAdapterMap, type DefaultTreeAdapterTypes as Html, type Parser } from 'parse5'

type List = Parser<DefaultTreeAdapterMap>['activeFormattingElements']

/** The list of `html-parser.ts`. `entries` holds the entries after the last marker; the parser reads no others. */
export interface FormattingElements extends List {
  /** Takes the elements in `dropped` out of the list. */
  drop(dropped: WeakSet<Html.ParentNode>): void
}

type ListClass = new (adapter: Parser<DefaultTreeAdapterMap>['treeAdapter']) => List
type FormattingElementsClass = new (...args: ConstructorParameters<ListClass>) => FormattingElements
let listClass: FormattingElementsClass | undefined

/** Built once from the class of `base`, which parse5 does not export. */
export function formattingElementsClass(base: List): FormattingElementsClass {
  if (listClass !== undefined) return listClass
  const Base = base.constructor as ListClass
  listClass = class extends Base {
    /** The entries in front of each marker, up to the one before it. */
    private readonly outer: List['entries'][] = []
    /** The elements to take out of the first `unread` lists of `outer` once they are read again. */
    private dropped: WeakSet<Html.ParentNode> | undefined
    private unread = 0

    override insertMarker(): void {
      this.outer.push(this.entries)
      this.entries = []
    }

    override clearToLastMarker(): void {
      this.entries = this.outer.pop() ?? []
      if (this.outer.length >= this.unread) return
      this.unread = this.outer.length
      this.sift()
    }

    drop(dropped: WeakSet<Html.ParentNode>): void {
      this.dropped = dropped
      this.unread = this.outer.length
      this.sift()
    }

    private sift(): void {
      this.entries = this.entries.filter((entry) => !('element' in entry && this.dropped?.has(entry.element)))
    }
  }
  return listClass
}
