// The directive that places endnotes is a top-level block after include expansion.
// Retain include ownership on both sides of that block for roundtrip templates.
import type { DocumentNode, IncludeNode, Node } from './ast.ts'
import type { RenderedDocument } from './html.ts'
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

export function sameNoteHtml(before: string, after: string): boolean {
  const line = / data-source-line="[0-9]+"/g
  return before === after || before.replace(line, '') === after.replace(line, '')
}
