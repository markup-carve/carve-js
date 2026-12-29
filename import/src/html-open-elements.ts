// The stack of open elements of `html-parser.ts`: parse5's, with a select that bounds the scopes and selects no mode.
import { html, type defaultTreeAdapter, type DefaultTreeAdapterMap, type DefaultTreeAdapterTypes as Html, type Parser } from 'parse5'

const $ = html.TAG_ID
const HEADINGS: readonly html.TAG_ID[] = [$.H1, $.H2, $.H3, $.H4, $.H5, $.H6]

export type Stack = Parser<DefaultTreeAdapterMap>['openElements']
export type StackClass = new (
  document: Html.ParentNode, adapter: typeof defaultTreeAdapter, handler: Parser<DefaultTreeAdapterMap>,
) => Stack
let stackClass: StackClass | undefined

/** Built once from the class of `base`, which parse5 does not export. */
export function openElementsClass(base: Stack): StackClass {
  if (stackClass !== undefined) return stackClass
  const Base = base.constructor as StackClass
  stackClass = class extends Base {
    /** The current default scope adds `select` to the elements parse5 stops at: none may be open above `slot`. */
    private belowNoSelect(slot: number): boolean {
      const select = this.indexOfTopmost($.SELECT)
      return select === -1 || slot >= select
    }

    override hasInScope(tag: html.TAG_ID, element?: Html.Element | null): boolean {
      return super.hasInScope(tag, element) && this.belowNoSelect(element ? this._indexOf(element) : this.indexOfTopmost(tag))
    }

    override hasInListItemScope(tag: html.TAG_ID): boolean {
      return super.hasInListItemScope(tag) && this.belowNoSelect(this.indexOfTopmost(tag))
    }

    override hasInButtonScope(tag: html.TAG_ID): boolean {
      return super.hasInButtonScope(tag) && this.belowNoSelect(this.indexOfTopmost(tag))
    }

    override hasNumberedHeaderInScope(): boolean {
      return super.hasNumberedHeaderInScope() && this.belowNoSelect(this.indexOfTopmostOf(HEADINGS))
    }

    /** The reset of the insertion mode asks this for the elements that select one, which a select no longer does. */
    override indexOfTopmostOf(tags: readonly html.TAG_ID[]): number {
      return super.indexOfTopmostOf(tags.filter((tag) => tag !== $.SELECT))
    }
  }
  return stackClass
}
