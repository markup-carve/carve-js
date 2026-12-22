// Headings and the directive that places endnotes are top-level blocks after include expansion.
// Retain include ownership around those blocks for roundtrip templates.
import type { DocumentNode, IncludeNode, Node } from './ast.ts'
import type { RenderedDocument } from './html.ts'
import { comparableValues } from './html-diff-values.ts'
import { comparableCode } from './html-highlights.ts'
import { indentHtml } from './render-diff-layout.ts'

type Children = DocumentNode['children']

export function notesDirective(node: Node | undefined): boolean {
  return node?.type === 'directive' && node.kind === 'footnotes'
}

function placementBlocks(children: Children): Children {
  for (const [at, node] of children.entries()) {
    if (notesDirective(node)) break
    if (node.type !== 'include' || !node.children) continue
    const host = placementBlocks(node.children).find(notesDirective)
    if (host) return children.slice(0, at).concat(splitInclude(node, node.children, host), children.slice(at + 1))
  }
  return children
}

/** The blocks of a view as the document writes them, with the headings of its includes where it has sections. */
export function topBlocks(view: { document: DocumentNode, noteSection: string }, sections: boolean): Children {
  const children = view.noteSection ? placementBlocks(view.document.children) : view.document.children
  return sections ? sectionBlocks(children) : children
}

/** C2-H-026: a heading of an expanded include opens a section of the document. */
function sectionBlocks(children: Children): Children {
  if (!children.some(includedHeading)) return children
  return children.flatMap(node => node.type === 'include' && node.children && includedHeading(node)
    ? splitInclude(node, node.children) : [node])
}

function includedHeading(node: Node): boolean {
  return node.type === 'include' && node.children !== undefined &&
    node.children.some(child => child.type === 'heading' || includedHeading(child))
}

// Keep headings on the same section stack as the directive. Runs between
// them still belong to the include for roundtrip template ownership.
function splitInclude(node: IncludeNode, inside: Children, host?: Node): Children {
  const blocks: Children = []
  let run: Children = []
  const finishRun = (): void => {
    if (run.length > 0) blocks.push({ ...node, children: run })
    run = []
  }
  for (const child of inside.flatMap(part => part.type === 'include' && part.children
    ? splitInclude(part, part.children, host) : [part])) {
    if (child !== host && child.type !== 'heading') { run.push(child); continue }
    finishRun()
    blocks.push(child)
  }
  finishRun()
  return blocks
}

// documentSteps applies the target heading depth once to each block.
export function relativeNotes(section?: RenderedDocument['noteSection']): { noteSection: string, noteBody: string } {
  if (!section) return { noteSection: '', noteBody: '' }
  return { noteSection: indentHtml(section.html, -section.level), noteBody: indentHtml(section.body, -section.level) }
}

export function sameNoteHtml(before: string, after: string): boolean {
  return before === after || comparableValues(comparableCode(before)) === comparableValues(comparableCode(after))
}
