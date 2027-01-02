import { pushReversed, spliceAll } from '../../arrays.ts'
import { cloneTree, type DocumentNode, forEachSlot, type HeadingNode, type IncludeNode, type Inline, type LinkNode,
  type Node, type XrefNode } from '../../ast.ts'
import { plainText } from '../../ast-text.ts'
import { cloneScoped, COPY_SCOPE } from '../../snippet-marks.ts'

const NOT_CHILDREN = new Set(['pos', 'segments', 'attrs', 'data', 'metadata', 'source', 'payload', 'props'])

function isNode(value: unknown): value is Node {
  return value !== null && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string'
}

/** What a rewrite returns for one node: `undefined` keeps it and visits its children; a list replaces it. */
export type Rewrite = (node: Node, ancestors: readonly Node[]) => Node[] | undefined

/** A node being walked: its child lists, a single child node that is entered without a visit, and the place reached. */
interface RewriteFrame { node: Node, parts: (unknown[] | Node)[] | null, part: number, at: number }

function frameOf(node: Node): RewriteFrame {
  return { node, parts: null, part: 0, at: 0 }
}

function childParts(node: Node, fallbacks: boolean): (unknown[] | Node)[] {
  const parts: (unknown[] | Node)[] = []
  for (const [key, value] of Object.entries(node)) {
    if (NOT_CHILDREN.has(key) || (key === 'fallback' && !fallbacks) || value === null || typeof value !== 'object') continue
    if (Array.isArray(value) || isNode(value)) parts.push(value)
    else for (const list of Object.values(value as Record<string, unknown>)) if (Array.isArray(list)) parts.push(list)
  }
  return parts
}

/**
 * Visits every node below `root` in document order, slots included, and splices in what `rewrite` returns. Extension
 * fallbacks are visited only with `fallbacks`, since they repeat what the slots hold. Without `intoReplacements` a
 * replacement is not visited again: a rewrite that copies text containing what it rewrites stays linear (carve#6540).
 * A view with snippet copies is deeper than the call stack (C2-N-093), so the walk keeps its own.
 */
export function rewriteTree(root: Node, rewrite: Rewrite, fallbacks: boolean, intoReplacements = true,
  ancestors: Node[] = []): void {
  const frames = [frameOf(root)]
  for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
    if (frame.parts === null) {
      frame.parts = childParts(frame.node, fallbacks)
      ancestors.push(frame.node)
    }
    const part = frame.parts[frame.part]
    if (part === undefined) {
      frames.pop()
      ancestors.pop()
    } else if (!Array.isArray(part)) {
      frame.part++
      frames.push(frameOf(part))
    } else if (frame.at >= part.length) {
      frame.part++
      frame.at = 0
    } else rewriteItem(part, frame, rewrite, ancestors, frames, intoReplacements)
  }
}

function rewriteItem(list: unknown[], frame: RewriteFrame, rewrite: Rewrite, ancestors: Node[], frames: RewriteFrame[],
  intoReplacements: boolean): void {
  const at = frame.at++
  const item = list[at]
  if (!isNode(item)) return
  const replaced = rewrite(item, ancestors)
  if (replaced === undefined) {
    frames.push(frameOf(item))
    return
  }
  // A one-for-one transform must not copy the whole sibling tail at every node.
  if (replaced.length === 1) list[at] = replaced[0]
  else spliceAll(list, at, 1, replaced)
  frame.at = at + replaced.length
  if (intoReplacements) pushReversed(frames, replaced.map(frameOf))
}

export function visitTree(root: Node, visit: (node: Node, ancestors: readonly Node[]) => void, fallbacks: boolean): void {
  rewriteTree(root, (node, ancestors) => {
    visit(node, ancestors)
    return undefined
  }, fallbacks)
}

/** C2-X-054: a node the transform inserts or marks is declared on the view. */
export function declare(view: DocumentNode, name: string, slots: readonly string[] = []): void {
  const declarations = view.extensions ?? []
  if (!declarations.some((entry) => entry.name === name)) declarations.push({ name, version: '1', required: false, slots: [...slots] })
  view.extensions = declarations
}

/** C2-N-075: whether a node below `ancestors`, the view first, stands at the top level: only expanded includes are around it. */
export function isTopLevel(ancestors: readonly Node[]): boolean {
  return ancestors.every(({ type }, at) => at === 0 || type === 'include')
}

/** The scope of the document for `PlacedHeading`: null, or undefined where the view holds no include and so one scope. */
export function documentScope(view: DocumentNode): null | undefined {
  const pending: Node[] = [view]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'include') return null
    forEachSlot(node, (children) => { for (const child of children) if (child.type !== 'text') pending.push(child) })
  }
  return undefined
}

/** A heading with the include whose file it is read in (C2-N-054), or the scope of the document. */
export interface PlacedHeading { heading: HeadingNode, include: IncludeNode | null | undefined }

/** C2-X-077, C2-N-075: the top-level headings in document order, those of an expanded include in its place. */
export function topLevelHeadings(view: DocumentNode): PlacedHeading[] {
  const headings: PlacedHeading[] = []
  const collect = (nodes: readonly Node[], include: PlacedHeading['include']): void => {
    for (const node of nodes) {
      if (node.type === 'heading') {
        const origin = COPY_SCOPE.get(node)
        headings.push({ heading: node, include: origin === undefined ? include : origin })
      } else if (node.type === 'include' && node.children !== undefined) collect(node.children, node)
    }
  }
  collect(view.children, documentScope(view))
  return headings
}

export function headingId(heading: HeadingNode): string | undefined {
  return heading.attrs?.id ?? heading.generatedId
}

/**
 * C2-X-055 allocates generated ids again over the final view, from the edited text. A transform that edits the text of
 * a heading keeps its id by writing it as the heading's id.
 */
export function pinId(heading: HeadingNode): void {
  if (heading.attrs?.id !== undefined || heading.generatedId === undefined) return
  heading.attrs = { ...heading.attrs, id: heading.generatedId }
}

/** Marks render chrome a transform inserted, such as a section number, under the name of its extension. */
export function chrome<T extends Node>(node: T, owner: string): T {
  node.data = { [owner]: 'chrome' }
  return node
}

function isChrome(node: Node): boolean {
  return node.data !== undefined && Object.values(node.data).includes('chrome')
}

/**
 * The display text a transform derives from a heading: a copy of its inlines without inserted chrome, notes and ids.
 * Links in it are unwrapped where it is written inside a link (C2-H-081). It resolves as in the file of the heading.
 */
export function derivedInlines({ heading, include }: PlacedHeading): Inline[] {
  const own = heading.children.filter((node) => !isChrome(node))
  const copy = include === undefined ? cloneTree(own) : cloneScoped(own, include)
  const holder = { type: 'span', children: copy } as Node
  rewriteTree(holder, (node) => {
    if (isChrome(node) || node.type === 'footnote_ref' || node.type === 'inline_footnote') return []
    if (node.attrs?.id !== undefined) {
      const { id: _id, ...rest } = node.attrs
      if (Object.keys(rest).length === 0) delete node.attrs
      else node.attrs = rest
    }
    return undefined
  }, true)
  const first = copy[0]
  if (first?.type === 'text') first.value = first.value.trimStart()
  const last = copy[copy.length - 1]
  if (last?.type === 'text') last.value = last.value.trimEnd()
  return copy.filter((node) => node.type !== 'text' || node.value !== '')
}

/** Sets a pair of the attributes, replacing an authored key of any case (HTML attribute names fold case). */
export function setPair(node: Node, name: string, value: string): void {
  const pairs = (node.attrs?.keyValues ?? []).filter(([key]) => key.toLowerCase() !== name)
  pairs.push([name, value])
  node.attrs = { ...node.attrs, keyValues: pairs }
}

export function pairOf(node: Node, name: string): string | undefined {
  return node.attrs?.keyValues?.find(([key]) => key.toLowerCase() === name)?.[1]
}

export function removePair(node: Node, name: string): void {
  const pairs = node.attrs?.keyValues
  if (pairs === undefined) return
  const kept = pairs.filter(([key]) => key.toLowerCase() !== name)
  if (kept.length === pairs.length) return
  const attrs = { ...node.attrs }
  if (kept.length === 0) delete attrs.keyValues
  else attrs.keyValues = kept
  if (Object.keys(attrs).length === 0) delete node.attrs
  else node.attrs = attrs
}

/** The include whose definitions a node sees first (C2-N-054) or null. A snippet copy keeps that of its origin (C2-N-092). */
export function fileOf(node: Node, ancestors: readonly Node[]): IncludeNode | null {
  for (let at = ancestors.length; at > 0; at--) {
    const origin = COPY_SCOPE.get(at === ancestors.length ? node : ancestors[at]!)
    if (origin !== undefined) return origin
    const around = ancestors[at - 1]!
    if (around.type === 'include') return around
  }
  return null
}

/** Whether a link is a reference that a heading resolved (C2-H-083), before or after `freezeReferences`. */
export function headingReferences(view: DocumentNode): LinkNode[] {
  const definitions = new Map<string, Set<IncludeNode | null>>()
  const outer = new Map<IncludeNode, IncludeNode | null>()
  const links: { link: LinkNode, file: IncludeNode | null }[] = []
  visitTree(view, (node, ancestors) => {
    if (node.type === 'include') outer.set(node, fileOf(node, ancestors))
    else if (node.type === 'link_reference_definition') {
      const files = definitions.get(node.key) ?? new Set<IncludeNode | null>()
      definitions.set(node.key, files.add(fileOf(node, ancestors)))
    } else if (node.type === 'link' && node.href?.startsWith('#') === true &&
      (node.key !== undefined || frozenHeadingUse(node)?.kind === 'reference')) {
      links.push({ link: node, file: fileOf(node, ancestors) })
    }
  }, true)
  return links.filter(({ link, file }) => {
    const defining = link.key === undefined ? undefined : definitions.get(link.key)
    if (defining === undefined) return true
    for (let at = file; at !== null; at = outer.get(at) ?? null) if (defining.has(at)) return false
    return !defining.has(null)
  }).map(({ link }) => link)
}

interface FrozenHeadingUse { kind: 'reference' | 'xref'; key: string; form?: LinkNode['refForm'] }

export const PERMALINKS = 'carve.headingPermalinks'
export const NUMBERS = 'carve.headingNumbers'

// A host transform may pass the view through tree JSON, whose reader replaces U+0000 (C2-A-044).
const XREF = 'heading-xref\x1f'
const REFERENCE = 'heading-reference\x1f'
const FORMS = new Map<string, LinkNode['refForm']>([['c', 'collapsed'], ['s', 'shortcut'], ['f', undefined]])

/** `data` with the mark of `owner` in the place of any mark it holds, which would be read first. */
function marked(data: LinkNode['data'], owner: string, mark: string): NonNullable<LinkNode['data']> {
  const rest = Object.entries(data ?? {}).filter(([name, value]) => (name !== NUMBERS && name !== PERMALINKS) ||
    typeof value !== 'string' || (!value.startsWith(XREF) && !value.startsWith(REFERENCE)))
  return { ...Object.fromEntries(rest), [owner]: mark }
}

/** Source spelling carried through the copy between document transforms and the profile render. */
export function frozenHeadingUse(link: LinkNode): FrozenHeadingUse | undefined {
  if (link.data === undefined) return undefined
  for (const owner of [NUMBERS, PERMALINKS]) {
    const mark = link.data[owner]
    if (typeof mark !== 'string') continue
    if (mark.startsWith(XREF)) return { kind: 'xref', key: mark.slice(XREF.length) }
    const form = mark.charAt(REFERENCE.length)
    if (!mark.startsWith(REFERENCE) || !FORMS.has(form)) continue
    return { kind: 'reference', key: mark.slice(REFERENCE.length + 1), form: FORMS.get(form) }
  }
  return undefined
}

/**
 * The render resolves a reference against the heading text again, so a transform that edits that text first turns each
 * reference a heading resolved into a direct link to the same id.
 */
export function freezeReferences(view: DocumentNode, owner: string): void {
  for (const link of headingReferences(view)) {
    if (link.key === undefined) continue
    const key = link.key
    const form = link.refForm
    delete link.key
    delete link.namespace
    delete link.refForm
    const code = form === 'collapsed' ? 'c' : form === 'shortcut' ? 's' : 'f'
    link.data = marked(link.data, owner, `${REFERENCE}${code}${key}`)
  }
}

/** The display text of each heading id, read before a transform edits the headings. */
export function headingTexts(view: DocumentNode): Map<string, Inline[]> {
  const texts = new Map<string, Inline[]>()
  const outside = documentScope(view)
  visitTree(view, (node, ancestors) => {
    if (node.type !== 'heading') return
    const id = headingId(node)
    if (id !== undefined && !texts.has(id)) texts.set(id, derivedInlines({ heading: node, include: fileOf(node, ancestors) ?? outside }))
  }, false)
  return texts
}

/**
 * A cross-reference writes the text of its heading (C2-I-096), which the render reads from the edited heading. Each one
 * to a heading in `texts` becomes a direct link with the text from before the edit.
 */
export function freezeCrossReferences(view: DocumentNode, texts: ReadonlyMap<string, Inline[]>, owner: string): void {
  rewriteTree(view, (node) => {
    const text = titleReferenced(node, texts)
    if (text === undefined) return undefined
    return [crossReferenceLink(node as XrefNode, copiedTitle(text, texts, owner), owner)]
  }, true, false)
}

/** The display text of the heading a title cross-reference resolves to in `texts`. */
function titleReferenced(node: Node, texts: ReadonlyMap<string, Inline[]>): Inline[] | undefined {
  if (node.type !== 'xref' || node.namespace !== 'heading' || (node.display !== undefined && node.display !== 'title')) return undefined
  return texts.get(node.key)
}

export function crossReferenceLink(xref: XrefNode, children: Inline[], owner: string): LinkNode {
  const link: LinkNode = { type: 'link', href: `#${xref.key}`, children }
  if (xref.attrs !== undefined) link.attrs = xref.attrs
  link.data = marked(xref.data, owner, `${XREF}${xref.key}`)
  return link
}

/**
 * carve#6540: a copy of a heading title, in which a cross-reference stays a link to its target with the target's plain
 * title. It copies no title again, so the copies stay linear in the input and a title that cites itself ends.
 */
export function copiedTitle(title: readonly Inline[], texts: ReadonlyMap<string, Inline[]>, owner: string): Inline[] {
  const holder = { type: 'span', children: cloneScoped(title) } as Node & { children: Inline[] }
  rewriteTree(holder, (node) => {
    const text = titleReferenced(node, texts)
    return text === undefined ? undefined : [crossReferenceLink(node as XrefNode, [{ type: 'text', value: plainText(text) }], owner)]
  }, true, false)
  return holder.children
}
