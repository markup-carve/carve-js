// C2-H-186: which elements the import reads as snippet uses, for the page pass that runs before the reader.
import { defaultTreeAdapter, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { content, isElement } from './html-dom.ts'
import { isBlockElement } from './html-elements.ts'
import { carrierOrdinal } from './html-snippets.ts'
import { append } from '../../src/append.ts'

type Tree = Html.Document | Html.DocumentFragment

/** What an adapter gives the page pass beside the tree. */
export interface PageReader {
  /** Whether a paragraph becomes a list item after the pass, where no snippet carrier is read. */
  leaves(node: Html.Element): boolean
  /** Does to a tree what the adapter does after the pass. */
  finish(roots: Tree): void
  /** Imports a finished tree and gives the elements whose carrier was accepted. */
  accepted(roots: Tree): ReadonlySet<Html.Element>
}

/** The elements whose carrier has the mode read where it stands, and whether two carriers have one ordinal. */
export function snippetCarriers(roots: Tree, leaves: PageReader['leaves']): { fitting: Set<Html.Element>, repeats: boolean } {
  const fitting = new Set<Html.Element>()
  const ordinals = new Set<string>()
  let repeats = false
  const pending: Html.ChildNode[] = [...roots.childNodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (!isElement(node)) continue
    for (const child of content(node)) pending.push(child)
    const carrier = carrierOrdinal(node)
    if (carrier === undefined) continue
    repeats ||= ordinals.has(carrier.n)
    ordinals.add(carrier.n)
    if (carrier.mode === 'block' ? node.tagName === 'p' && !leaves(node) : !isBlockElement(node)) fitting.add(node)
  }
  return { fitting, repeats }
}

/** A copy of a tree, and the element each copied element stands for. */
export class TreeCopy {
  readonly roots: Tree
  private readonly originals = new Map<Html.Element, Html.Element>()

  constructor(roots: Tree) {
    this.roots = { ...roots, childNodes: [] }
    const pending: Array<readonly [from: Html.ParentNode, to: Html.ParentNode]> = [[roots, this.roots]]
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const [from, to] = next
      to.childNodes = from.childNodes.map(node => {
        const copy = { ...node, parentNode: to }
        if (isElement(node) && isElement(copy)) append(pending, this.element(node, copy))
        return copy
      })
    }
  }

  private element(node: Html.Element, copy: Html.Element): Array<readonly [Html.ParentNode, Html.ParentNode]> {
    this.originals.set(copy, node)
    copy.attrs = node.attrs.map(entry => ({ ...entry }))
    if (!isTemplate(node) || !isTemplate(copy)) return [[node, copy]]
    const inside = defaultTreeAdapter.createDocumentFragment()
    defaultTreeAdapter.setTemplateContent(copy, inside)
    return [[node, copy], [defaultTreeAdapter.getTemplateContent(node), inside]]
  }

  /** The original elements that `copies` stand for. */
  originalsOf(copies: ReadonlySet<Html.Element>): Set<Html.Element> {
    return new Set([...copies].flatMap(copy => this.originals.get(copy) ?? []))
  }
}

function isTemplate(node: Html.Element): node is Html.Template {
  return node.tagName === 'template' && 'content' in node
}
