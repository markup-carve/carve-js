// C2-W-145: a column span that no mark cell of the tree gives is written as at most 1,000 columns, so that a small tree
// gives no source that grows with the count. The counts are cut in a copy before any other part of the writer reads them.
import type { DocumentNode, TableCellNode, TableRowNode } from './ast.ts'
import { type Diagnostic, type Frame, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { eachBlock, markedColumns } from './write-spans.ts'
import { holdsFallback, lossOf } from './write-state.ts'
import { isClaimedCaption, writesSlot } from './write-unhosted-fields.ts'
import type { WriteOutput } from './write.ts'

/** `written_colspan` in `data/limits.json` of the specification. */
const WRITTEN_COLSPAN = 1000

/** The cells of `row` past the limit. */
function wideCells({ children }: TableRowNode): TableCellNode[] {
  return children.filter(({ span, colspan = 1 }, at) =>
    colspan > WRITTEN_COLSPAN && span === undefined && !markedColumns(children, at, colspan))
}

/** Every cell past the limit in the block skeleton of `document`. */
function wideCellsIn(document: DocumentNode): TableCellNode[] {
  // Most documents of prose hold no table, and the walk of their skeleton is not needed to know it.
  if (document.children.every(({ type }) => type === 'paragraph' || type === 'heading')) return []
  const cells: TableCellNode[] = []
  eachBlock(document, (node) => { if (node.type === 'table_row') for (const cell of wideCells(node)) cells.push(cell) })
  return cells
}

/** Whether a table below `frame` can be in the source: a cell and a caption are written as text (C2-W-012). */
function holdsTables({ node }: Frame): boolean {
  return node.type !== 'table_cell' && node.type !== 'caption'
}

/** The losses `diagnostics` of the write with cut counts, and one for each count that the source shows cut. */
function withCutCounts(document: DocumentNode, diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const pathsOf = (matches: (entry: Diagnostic) => boolean): Set<string> =>
    new Set(diagnostics.flatMap((entry) => matches(entry) && entry.path !== undefined ? [entry.path] : []))
  const fallbacks = pathsOf(holdsFallback)
  const fields = pathsOf(({ code }) => code === 'field-unspellable')
  const lost = pathsOf(({ code }) => code === 'structure-unspellable')
  const wide = new Set<unknown>()
  const cuts: Diagnostic[] = []
  walkPlaces(document, (frame, ordinal) => {
    const { node, above, step } = frame
    frame.mark = above === null || (above.mark && holdsTables(above) && writesSlot(above, step, fallbacks, fields)) ||
      (above.above?.mark === true && isClaimedCaption(frame))
    if (!frame.mark) return
    if (node.type === 'table_row') for (const cell of wideCells(node)) wide.add(cell)
    if (!wide.has(node)) return
    const place = placeOf(frame, ordinal)
    // A lost cell covers its count, and a mark that the source lost already names it.
    if (lost.has(place.pointer) || fields.has(`${place.pointer}/colspan`)) return
    const cut = lossOf(node, 'colspan')
    placeAt(cut, node, place, '/colspan')
    cuts.push(cut)
  })
  // C2-W-158 does not order two fields of one node: the count stands in front, as in the order of the fields.
  return inDocumentOrder(document, [...cuts, ...diagnostics])
}

/** Writes `document` with `write`, with each count past the limit cut to it and reported (C2-W-117). */
export function withinSpanLimit<Written extends { readonly output: WriteOutput }>(document: DocumentNode,
  write: (document: DocumentNode) => Written): Written {
  if (wideCellsIn(document).length === 0) return write(document)
  const limited = copySlotTree(document)
  for (const cell of wideCellsIn(limited)) cell.colspan = WRITTEN_COLSPAN
  const written = write(limited)
  written.output.diagnostics = withCutCounts(document, written.output.diagnostics)
  return written
}
