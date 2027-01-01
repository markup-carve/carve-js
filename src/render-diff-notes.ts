// renderDiff: the notes of a document and the definitions of its included files, which stand apart from the blocks.
import { DEFINITION_TYPES, type DocumentNode, forEachSlot, type Node } from './ast.ts'
import { type Step } from './diff-align.ts'
import type { RenderedDocument } from './html.ts'
import { comparableValues } from './html-diff-values.ts'
import { comparableCode } from './html-highlights.ts'
import { indentHtml } from './render-diff-layout.ts'

/** Blocks that write nothing but a template under `roundtrip`. */
export const UNWRITTEN: readonly string[] = ['frontmatter', ...DEFINITION_TYPES]

export function notesDirective(node: Node | undefined): boolean {
  return node?.type === 'directive' && node.kind === 'footnotes'
}

/** Adds the blocks that stand in an expanded include of `document` to `found`. */
export function addIncludedBlocks(document: DocumentNode, found: Set<Node>): void {
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'include') for (const child of node.children ?? []) found.add(child)
    forEachSlot(node, (nodes) => { for (const child of nodes) pending.push(child) }, undefined, document.extensions)
  }
}

export function isIncludedDefinition(node: Node, included: ReadonlySet<Node> | undefined): boolean {
  return UNWRITTEN.includes(node.type) && included?.has(node) === true
}

/** C2-H-216: each run of snippet definitions that holds an included one as one step under an include, so render writes one template. */
export function definitionRuns(steps: readonly Step<Node>[], included: ReadonlySet<Node> | undefined): readonly Step<Node>[] {
  if (included === undefined || included.size === 0) return steps
  const out: Step<Node>[] = []
  let run: Step<Node>[] = []
  const held = (nodes: Node[]): Node => ({ type: 'include', path: '', children: nodes as DocumentNode['children'] })
  const closeRun = (): void => {
    if (!run.some(({ next }) => next !== undefined && included.has(next))) for (const step of run) out.push(step)
    else out.push({ kind: run.every(({ kind }) => kind === 'same') ? 'same' : 'new',
      old: held(run.flatMap(({ old }) => old ?? [])), next: held(run.flatMap(({ next }) => next ?? [])) })
    run = []
  }
  for (const step of steps) {
    if (step.next?.type === 'snippet_definition') { run.push(step); continue }
    // A deleted definition writes nothing, so it parts no run.
    if (step.kind !== 'old' || !UNWRITTEN.includes(step.old!.type)) closeRun()
    out.push(step)
  }
  closeRun()
  return out
}

// documentSteps applies the target heading depth once to each block.
export function relativeNotes(section?: RenderedDocument['noteSection']): { noteSection: string, noteBody: string } {
  if (!section) return { noteSection: '', noteBody: '' }
  return { noteSection: indentHtml(section.html, -section.level), noteBody: indentHtml(section.body, -section.level) }
}

export function sameNoteHtml(before: string, after: string): boolean {
  return before === after || comparableValues(comparableCode(before)) === comparableValues(comparableCode(after))
}
