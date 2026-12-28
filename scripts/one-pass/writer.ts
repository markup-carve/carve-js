// Experimental source spelling for carve#7021. Never imported by the package or the CLI.
// One decision per text position, then one emission. Only the caller may check the result.
import { type DocumentNode, forEachSlot, isInlineParent, type Node, writtenCaption } from '../../src/ast.ts'
import { writeBlocks } from '../../src/write-block-sequence.ts'
import { canSpellSource } from '../../src/write-extension-source.ts'
import { flattenSlots } from '../../src/write-flatten.ts'
import { usesHardBreakOpener } from '../../src/write-hard-break-div.ts'
import { BARE_BREAKS, IN_CELL, TICKED_CELL } from '../../src/write-inline.ts'
import { addAsked } from '../../src/write-layout-sidecar.ts'
import { pairEscapes } from '../../src/write-pairs.ts'
import { notePlaces, type Plan } from '../../src/write-plan.ts'
import { withSourceAlts } from '../../src/write-source-links.ts'
import { addSpanMarks } from '../../src/write-spans.ts'
import { createWriter, type Writer } from '../../src/write-state.ts'
import { tableFormat } from '../../src/write-table.ts'
import { FRONTMATTER_OPEN } from '../../src/write-tables.ts'
import { trimLineEnds } from '../../src/write-trim.ts'
import { prepareDocumentWriter, type WriteOptions } from '../../src/write.ts'
import { decideLeaf } from './leaf.ts'

class DirectWriter {
  readonly state: Writer
  private readonly context: Pick<Plan, 'places'> = { places: new Map() }

  constructor(options: WriteOptions) {
    this.state = createWriter(options.layout === undefined ? null : new Map(), options.alignTables === true, undefined, options.extensions)
    this.state.directSpelling = true
    this.state.kindRounds = false
  }

  private visit(node: Node, flags: number, captionBody = false): void {
    const w = this.state
    if (node.type === 'block_extension' && node.source !== undefined && canSpellSource(node.source, true)) {
      // Keep the extension's own source without asking the core reader to validate its body.
      const caption = writtenCaption(node)
      if (caption !== undefined) this.visit(caption, flags)
      return
    }
    if (node.type === 'line_block' || (node.type === 'div' && usesHardBreakOpener(w, node))) flags |= BARE_BREAKS
    if (node.type === 'cell_paragraph') flags |= IN_CELL | TICKED_CELL
    forEachSlot(node, (children, slot) => {
      if (slot === 'title' || slot === 'short' || (slot === 'children' && isInlineParent(node))) {
        const context = { title: slot === 'title', caption: captionBody || slot === 'short', label: node.type === 'leaf_extension' }
        decideLeaf(w, children, flags, this.context.places.get(children), context)
      } else {
        for (const child of children) this.visit(child, flags, node.type === 'caption')
      }
    })
  }

  emit(tree: DocumentNode): string {
    const w = this.state
    notePlaces(this.context, tree.children, true)
    addAsked(w, pairEscapes(tree.children, w.escapes))
    this.visit(tree, 0)
    writeBlocks(w, tree.children, '', 0, false)
    if (w.parses !== 0 || w.labelReads.size !== 0) throw new Error('Unexpected readback during direct spelling')
    if (tree.children[0]?.type === 'paragraph' &&
      (w.lines[0] === FRONTMATTER_OPEN || w.lines[0]?.startsWith('\uFEFF'))) w.lines.unshift('')
    return w.lines.join('\n') + '\n'
  }
}

export function onePass(input: DocumentNode, options: WriteOptions = {}): string {
  const writer = new DirectWriter(options)
  const w = writer.state
  const tree = withSourceAlts(w, input)
  prepareDocumentWriter(w, tree, options.layout)
  const undoTrim = trimLineEnds(tree, table => tableFormat(w, table) !== 'pipe')
  try {
    const undoSlots = flattenSlots(w, tree, { lost: [], made: new Set() })
    try {
      const spans = addSpanMarks(tree)
      try { return writer.emit(tree) } finally { spans?.restore() }
    } finally { undoSlots?.() }
  } finally { undoTrim?.() }
}
