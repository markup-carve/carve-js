// C2-W-117: `text` and `non_breaking_space` host no attribute block (C2-I-036), so their `attrs`, `lang` and `dir`
// are left out before the writer runs and each one is reported at its own path.
import {
  type DocumentNode, type ExtensionDeclaration, forEachSlot, type InlineExtensionNode, type BlockExtensionNode, type Node,
  type NonBreakingSpaceNode, SPEC_ORDER, type TextNode,
} from './ast.ts'
import { type Diagnostic, type Frame, inDocumentOrder, placeOf, walkPlaces } from './diagnostics.ts'
import { copySlotTree } from './write-slot-copy.ts'

const FIELDS = ['attrs', 'lang', 'dir'] as const

type Unhosted = TextNode | NonBreakingSpaceNode
type Extension = BlockExtensionNode | InlineExtensionNode

/** What of a supplied tree has no place in source and is taken out of the tree the writer sees. */
export interface Unwritten {
  /** C2-A-224: a node carries a host id. */
  ids: boolean
  /** A node without an attribute block carries a field that only such a block spells. */
  fields: boolean
}

function isUnhosted(node: Node): node is Unhosted {
  return node.type === 'text' || node.type === 'non_breaking_space'
}

function holdsUnhostedField(node: Node): boolean {
  return isUnhosted(node) && (node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined)
}

/** Reads the tree once for both kinds of fields. */
export function unwrittenFields(root: Node, declarations: readonly ExtensionDeclaration[] = []): Unwritten {
  const found: Unwritten = { ids: false, fields: false }
  const visit = (node: Node): void => {
    if (node.id !== undefined) found.ids = true
    if (holdsUnhostedField(node)) found.fields = true
    forEachSlot(node, (children) => { for (const child of children) visit(child) }, SPEC_ORDER, declarations)
  }
  visit(root)
  return found
}

function isQualifiedExtension(node: Node): node is Extension {
  return (node.type === 'block_extension' || node.type === 'inline_extension') && node.name.includes('.')
}

/**
 * A copy of `document` without the fields of `unwritten`. C2-X-049: a `registered` extension that loses a field does not
 * read back to an equal node, so its copy has no source record and the writer writes the fallback.
 */
export function withoutUnwritten(document: DocumentNode, unwritten: Unwritten, registered: ReadonlySet<string>): DocumentNode {
  const copy = copySlotTree(document)
  const strip = (node: Node): boolean => {
    if (unwritten.ids) delete node.id
    let lost = holdsUnhostedField(node)
    if (lost) for (const field of FIELDS) delete node[field]
    forEachSlot(node, (children) => { for (const child of children) if (strip(child)) lost = true }, undefined, copy.extensions)
    if (lost && isQualifiedExtension(node) && registered.has(node.name)) delete node.source
    return lost
  }
  strip(copy)
  return copy
}

/** Whether the source spells what stands below `parent` through `step`, given the paths of the nodes and fields lost. */
function writesSlot(parent: Frame, step: string, structures: ReadonlySet<string>, fields: ReadonlySet<string>): boolean {
  const slot = step.replace(/\/\d+$/u, '')
  if (slot.startsWith('metadata')) return false
  if (parent.node.type === 'include') return slot !== 'children'
  const path = placeOf(parent, 0).pointer
  if (isQualifiedExtension(parent.node)) return structures.has(path) && slot === 'fallback'
  return !fields.has(`${path}/${slot}`)
}

function fieldLoss(node: Unhosted, field: string, path: string): Diagnostic {
  return { code: 'field-unspellable', severity: 'warning', channel: 'render-loss',
    message: `Carve source cannot spell the field ${field} of a ${node.type} node here`, path: `${path}/${field}` }
}

/** The losses of the writer on the stripped tree together with one per field that was taken out of `document`. */
export function withUnhostedLosses(document: DocumentNode, diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const pathsOf = (code: Diagnostic['code']): Set<string> =>
    new Set(diagnostics.flatMap((entry) => entry.code === code && entry.path !== undefined ? [entry.path] : []))
  const structures = pathsOf('structure-unspellable')
  const fields = pathsOf('field-unspellable')
  const losses: Diagnostic[] = []
  walkPlaces(document, (frame, ordinal) => {
    const { node, above, step } = frame
    frame.mark = above === null || (above.mark && writesSlot(above, step, structures, fields))
    if (!frame.mark || !isUnhosted(node) || !holdsUnhostedField(node)) return
    const { pointer } = placeOf(frame, ordinal)
    for (const field of FIELDS) if (node[field] !== undefined) losses.push(fieldLoss(node, field, pointer))
  })
  return inDocumentOrder(document, [...losses, ...diagnostics])
}
