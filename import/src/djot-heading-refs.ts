// Keep Djot's selected auto heading across the HTML bridge while Carve allocates its own heading ids.
import type { Doc, HTMLRenderer, Image, Link } from '@markup-carve/djot-importer'
import { captionOf, childNodes, titleOf, type DocumentNode, type Node } from '../../src/ast.ts'
import { resolveTree } from '../../src/index.ts'
import { unusedMark } from './unused-mark.ts'

interface DjotNode { tag?: string, reference?: string, children?: DjotNode[], caption?: DjotNode,
  text?: string, attributes?: Record<string, string>, autoAttributes?: Record<string, string> }
interface Marker { holder: DjotNode, oldId: string }
export interface DjotHeadingRefs { byKey: Map<string, string>, markers: Map<string, Marker> }

function walkDjot(roots: readonly DjotNode[], visit: (node: DjotNode) => void): void {
  const pending = [...roots].reverse()
  while (pending.length > 0) {
    const node = pending.pop()!
    visit(node)
    if (node.caption !== undefined) pending.push(node.caption)
    if (node.children !== undefined) for (let at = node.children.length - 1; at >= 0; at--) pending.push(node.children[at]!)
  }
}

/** Djot's heading-reference key is its string content with whitespace collapsed. */
function headingKey(heading: DjotNode): string {
  let content = ''
  walkDjot([heading], node => {
    if (node.text !== undefined) content += node.text
    else if (node.tag === 'soft_break' || node.tag === 'hard_break') content += '\n'
  })
  return content.trim().replace(/[ \t\r\n]+/g, ' ')
}

/** Djot's first heading for a reference key decides whether its destination is authored. */
function firstAuthoredHeadingKeys(roots: readonly DjotNode[]): Set<string> {
  const seen = new Set<string>()
  const authored = new Set<string>()
  walkDjot(roots, node => {
    if (node.tag !== 'section' && node.tag !== 'heading') return
    const heading = node.tag === 'section' ? node.children?.[0] : node
    if (heading?.tag !== 'heading') return
    const key = headingKey(heading)
    if (seen.has(key)) return
    seen.add(key)
    if (node.attributes?.id !== undefined) authored.add(key)
  })
  return authored
}

/** Record only auto references used by links and images; an authored definition takes precedence in Djot. */
export function djotHeadingRefs(doc: Doc, input: string): DjotHeadingRefs | undefined {
  if (!input.includes('][') || Object.keys(doc.autoReferences).length === 0) return undefined
  const used = new Map<string, string>()
  const notes = Object.values(doc.footnotes ?? {}) as DjotNode[]
  walkDjot([...(doc.children as DjotNode[]), ...notes], node => {
    const key = node.reference
    if ((node.tag !== 'link' && node.tag !== 'image') || key === undefined || Object.hasOwn(doc.references, key)) return
    const destination = doc.autoReferences[key]?.destination
    if (destination?.startsWith('#')) used.set(key, destination.slice(1))
  })
  if (used.size === 0) return undefined

  const prefix = `${unusedMark(input, 'carve-djot-heading-ref')}-`
  const authored = firstAuthoredHeadingKeys(doc.children as DjotNode[])
  const required = new Set([...used].filter(([key]) => !authored.has(key)).map(([, id]) => id))
  const byId = new Map<string, string>()
  const markers = new Map<string, Marker>()
  walkDjot(doc.children as DjotNode[], node => {
    if (node.tag !== 'section' && node.tag !== 'heading') return
    const id = node.autoAttributes?.id
    if (id === undefined || !required.has(id) || byId.has(id)) return
    const marker = `${prefix}${markers.size}`
    byId.set(id, marker)
    markers.set(marker, { holder: node, oldId: id })
  })
  if (markers.size === 0) return undefined
  const byKey = new Map<string, string>()
  for (const [key, id] of used) {
    const marker = byId.get(id)
    if (marker !== undefined && !authored.has(key)) byKey.set(key, marker)
  }
  return { byKey, markers }
}

/** Called after generated Djot attributes are stripped, before rendering the HTML bridge. */
export function markDjotHeadings(refs: DjotHeadingRefs | undefined): void {
  for (const [marker, { holder }] of refs?.markers ?? []) holder.autoAttributes = { ...holder.autoAttributes, id: marker }
}

/** Use the marker for this reference alone, so an explicit destination to the same fragment stays as authored. */
export function renderDjotHeadingReference(node: Link | Image, renderer: HTMLRenderer, refs: DjotHeadingRefs | undefined,
  render: () => string): string {
  const key = node.reference
  const marker = key === undefined ? undefined : refs?.byKey.get(key)
  const original = key === undefined ? undefined : renderer.autoReferences[key]
  if (marker === undefined || original === undefined || Object.hasOwn(renderer.references, key!)) return render()
  renderer.autoReferences[key!] = { ...original, destination: `#${marker}` }
  try { return render() } finally { renderer.autoReferences[key!] = original }
}

function nodesOf(document: DocumentNode): Node[] {
  const nodes: Node[] = []
  const pending: Node[] = [document]
  while (pending.length > 0) {
    const node = pending.pop()!
    nodes.push(node)
    const children = childNodes(node)
    const title = titleOf(node)
    const caption = captionOf(node)
    if (title !== undefined) for (let at = title.length - 1; at >= 0; at--) pending.push(title[at]!)
    if (caption !== undefined) pending.push(caption)
    for (let at = children.length - 1; at >= 0; at--) pending.push(children[at]!)
  }
  return nodes
}

function removeHeadingMarkers(nodes: readonly Node[], refs: DjotHeadingRefs): Map<number, string> {
  const headingMarkers = new Map<number, string>()
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    if (node.type !== 'heading') continue
    const marker = node.attrs?.id
    if (marker === undefined || !refs.markers.has(marker)) continue
    headingMarkers.set(at, marker)
    delete node.attrs!.id
    if (Object.keys(node.attrs!).length === 0) delete node.attrs
  }
  return headingMarkers
}

function nativeHeadingIds(document: DocumentNode, headingMarkers: ReadonlyMap<number, string>): Map<string, string> {
  const resolved = nodesOf(resolveTree(structuredClone(document)).document)
  const ids = new Map<string, string>()
  for (const [at, marker] of headingMarkers) {
    const heading = resolved[at]
    if (heading?.type === 'heading') {
      const id = heading.attrs?.id ?? heading.generatedId
      if (id !== undefined) ids.set(marker, id)
    }
  }
  return ids
}

/** Remove marker ids, allocate native ids, and rewrite just the marked auto reference links and images. */
export function restoreDjotHeadingRefs(children: DocumentNode['children'], refs: DjotHeadingRefs | undefined): void {
  if (refs === undefined) return
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const nodes = nodesOf(document)
  const headingMarkers = removeHeadingMarkers(nodes, refs)
  const ids = nativeHeadingIds(document, headingMarkers)
  const target = (destination: string | undefined): string | undefined => {
    const marker = destination?.startsWith('#') === true ? destination.slice(1) : undefined
    const old = marker === undefined ? undefined : refs.markers.get(marker)?.oldId
    return old === undefined ? undefined : `#${ids.get(marker!) ?? old.replaceAll('\0', '�')}`
  }
  for (const node of nodes) {
    const rewritten = node.type === 'link' ? target(node.href) : node.type === 'image' ? target(node.src) : undefined
    if (rewritten === undefined) continue
    if (node.type === 'link') node.href = rewritten
    else if (node.type === 'image') node.src = rewritten
  }
}
