// The directive that places endnotes is a top-level block after include expansion.
// Retain include ownership on both sides of that block for roundtrip templates.
import type { DocumentNode, IncludeNode, Node } from './ast.ts'
import type { RenderedDocument } from './html.ts'
import { comparableCode } from './html-highlights.ts'
import { indentHtml } from './render-diff-layout.ts'

type Children = DocumentNode['children']

export function notesDirective(node: Node | undefined): boolean {
  return node?.type === 'directive' && node.kind === 'footnotes'
}

export function placementBlocks(children: Children): Children {
  for (const [at, node] of children.entries()) {
    if (notesDirective(node)) break
    if (node.type !== 'include' || !node.children) continue
    const inside = placementBlocks(node.children)
    const index = inside.findIndex(notesDirective)
    if (index >= 0) return children.slice(0, at).concat(splitInclude(node, inside, index), children.slice(at + 1))
  }
  return children
}

// Keep headings on the same section stack as the directive. Runs between
// them still belong to the include for roundtrip template ownership.
function splitInclude(node: IncludeNode, inside: Children, index: number): Children {
  const blocks: Children = []
  let start = 0
  for (const [pos, child] of inside.entries()) {
    if (pos !== index && child.type !== 'heading') continue
    if (pos > start) blocks.push({ ...node, children: inside.slice(start, pos) })
    blocks.push(child)
    start = pos + 1
  }
  if (start < inside.length) blocks.push({ ...node, children: inside.slice(start) })
  return blocks
}

// documentSteps applies the target heading depth once to each block.
export function relativeNotes(section?: RenderedDocument['noteSection']): { noteSection: string, noteBody: string } {
  if (!section) return { noteSection: '', noteBody: '' }
  return { noteSection: indentHtml(section.html, -section.level), noteBody: indentHtml(section.body, -section.level) }
}

// Only the block elements of C2-H-016 receive a generated final annotation.
// Inline elements retain an authored attribute of the same name.
const ANNOTATED_BLOCK = /<(?:p|h[1-6]|pre|blockquote|ul|ol|li|dl|dt|dd|div|aside|figure|table|thead|tbody|tfoot|tr|hr|details|nav)\b[^>]*>/g

export function sameNoteHtml(before: string, after: string, sourceLines: boolean): boolean {
  const view = (html: string): string => {
    const code = comparableCode(html)
    if (!sourceLines) return code
    return code.replace(ANNOTATED_BLOCK, tag => tag.replace(/ data-source-line="[0-9]+"(?=\s*\/?>)/, ''))
  }
  return before === after || view(before) === view(after)
}
