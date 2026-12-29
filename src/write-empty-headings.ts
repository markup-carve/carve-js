// C2-W-057: a heading with no content is left out and reported. What it holds can write nothing in more ways than having no
// child, so such a heading is emptied before the write. Its report stands for what it held, but an extension in it and what
// the fallback of that holds have reports of their own, as have the fields that no text can carry (C2-W-117).
import { pushAll } from './arrays.ts'
import { childNodes, type DocumentNode, forEachSlot, isInlineParent, isQualifiedExtension, type Node, nodeAt } from './ast.ts'
import { type Diagnostic, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { isWritten, refusedSources } from './write-empty-bodies.ts'
import { type LeavingOut, MovedLists, owned, withRefused } from './write-moved-lists.ts'
import { omittedPair, writesFallback } from './write-pairs.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { withoutSources } from './write-source-places.ts'
import { lossOf } from './write-state.ts'
import { unhostedLosses } from './write-unhosted-fields.ts'
import type { WriteOptions, WriteOutput } from './write.ts'

const BLANK = /^[ \t\n]*$/u

/** Whether `node` writes nothing, or only blanks and line endings. A CR is content that its line loses (C2-W-016). */
function writesNothing(node: Node): boolean {
  if (node.type === 'text') return BLANK.test(node.value)
  if (node.type === 'abbreviation') return BLANK.test(node.key)
  if (node.type === 'citation_group') return BLANK.test(node.raw)
  if (node.type === 'soft_break') return true
  if (node.type === 'ruby') return node.pairs.length === 0
  if (node.type === 'small_caps') return node.children.every(writesNothing)
  if (node.type === 'inline_extension') return writesFallback(node) && (node.fallback ?? node.children).every(writesNothing)
  return omittedPair(node)
}

/** The paths of the headings of `document` that hold nodes, but no content. */
function emptyHeadings(document: DocumentNode): string[] {
  const found: string[] = []
  const pending: [node: Node, path: string][] = [[document, '']]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [node, path] = next
    if (node.type === 'heading' && node.children.length > 0 && node.children.every(writesNothing)) found.push(path)
    if (isInlineParent(node)) continue
    forEachSlot(node, (children, step) => {
      if (step === 'caption' || !isWritten(node, step)) return
      children.forEach((child, at) => { pending.push([child, `${path}/${step}/${at}`]) })
    }, undefined, document.extensions)
  }
  return found
}

/** The paths of the extensions in `nodes`, and of what their fallback holds. A blank text there is no loss of its own. */
function lostIn(nodes: readonly Node[], slot: string, inFallback: boolean): string[] {
  return nodes.flatMap((node, at) => {
    const path = `${slot}/${at}`
    const isExtension = isQualifiedExtension(node)
    const own = isExtension || (inFallback && node.type !== 'text') ? [path] : []
    const [step, held] = node.type === 'inline_extension' && node.fallback !== undefined ? ['fallback', node.fallback]
      : ['children', childNodes(node)]
    return [...own, ...lostIn(held, `${path}/${step}`, isExtension || (inFallback && node.type === 'small_caps'))]
  })
}

/** `kept` with a loss at each of the paths `lost`, and at each field of a text in `headings` that source has no place for. */
function withLost(document: DocumentNode, kept: readonly Diagnostic[], headings: ReadonlySet<string>,
  lost: ReadonlySet<string>): Diagnostic[] {
  const losses: Diagnostic[] = []
  walkPlaces(document, (frame, ordinal) => {
    const { node, above, step } = frame
    const place = placeOf(frame, ordinal)
    // The loss of a node covers what stands in a slot that is never written.
    const isHeld = above?.mark === true &&
      (above.node.type === 'citation_group' ? !step.startsWith('metadata/') : isWritten(above.node, step.replace(/\/\d+$/u, '')))
    frame.mark = isHeld || headings.has(place.pointer)
    if (isHeld && node.type === 'text') pushAll(losses, unhostedLosses(node, place))
    if (!lost.has(place.pointer)) return
    const entry = lossOf(node, null)
    placeAt(entry, node, place, '')
    losses.push(entry)
  })
  return inDocumentOrder(document, [...kept, ...losses])
}

type Written = LeavingOut & { output: WriteOutput }

function writeEmptied<T extends Written>(document: DocumentNode, options: WriteOptions | undefined, headings: readonly string[],
  write: (document: DocumentNode, options: WriteOptions | undefined) => T): T {
  const copy = copySlotTree(document)
  const lists = new MovedLists()
  const lost: string[] = []
  for (const path of headings) {
    const node = nodeAt(copy, path)
    if (node?.type !== 'heading') continue
    const slot = `${path}/children`
    pushAll(lost, lostIn(node.children, slot, false))
    owned(node.children).length = 0
    lists.add(node.children, slot, [])
  }
  const written = write(copy, lists.options(options))
  const { output } = written
  return withRefused({ ...written, output: { ...output,
    diagnostics: withLost(document, output.diagnostics, new Set(headings), new Set(lost)) } },
  lost.filter((path) => { const node = nodeAt(document, path); return node !== null && isQualifiedExtension(node) }))
}

/** Writes `document` with `write`, each heading without content as one without children. */
export function withEmptyHeadings<T extends Written>(document: DocumentNode, options: WriteOptions | undefined,
  write: (document: DocumentNode, options: WriteOptions | undefined) => T): T {
  const headings = emptyHeadings(document)
  const written = headings.length === 0 ? write(document, options) : writeEmptied(document, options, headings, write)
  // C2-X-023: a source that gave way to its fallback can leave a heading empty, or bring one in.
  const leftOut = [...written.stats.leftOut ?? []].filter((path) => {
    const node = nodeAt(document, path)
    return node !== null && isQualifiedExtension(node) && node.source !== undefined
  })
  const refused = [...new Set([...leftOut, ...refusedSources(document, written.output.diagnostics)])]
  if (refused.length === 0) return written
  const spelled = withoutSources(document, refused)
  if (emptyHeadings(spelled).length === headings.length) return written
  return withRefused(withEmptyHeadings(spelled, options, write), refused)
}
