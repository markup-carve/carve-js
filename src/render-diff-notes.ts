// renderDiff: the notes of a document and the definitions of its included files, which stand apart from the blocks.
import { treeKey } from './ast-json.ts'
import { DEFINITION_TYPES, type DocumentNode, forEachSlot, type Node } from './ast.ts'
import { type Step } from './diff-align.ts'
import type { RenderedDocument } from './html.ts'
import { comparableValues } from './html-diff-values.ts'
import { comparableCode } from './html-highlights.ts'
import { includedSnippets } from './included-definitions.ts'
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

type Definition = Extract<Node, { type: 'snippet_definition' | 'abbreviation_def' }>

/** Whether a template holds `node` under `roundtrip` (C2-N-079: an included abbreviation has none). */
function inTemplate(node: Node, included: ReadonlySet<Node> | undefined): node is Definition {
  return node.type === 'snippet_definition' || (node.type === 'abbreviation_def' && included?.has(node) !== true)
}

/** Each step with one for every definition that an include brought into its block, which `render` writes behind it. */
function* withIncludedSnippets(steps: readonly Step<Node>[]): Generator<Step<Node>> {
  for (const step of steps) {
    yield step
    if (step.next === undefined || step.next.type === 'snippet_definition') continue
    const added = includedSnippets(step.next)
    const known = new Set(added.length === 0 || step.old === undefined ? [] : includedSnippets(step.old).map(treeKey))
    for (const next of added) yield { kind: known.has(treeKey(next)) ? 'same' : 'new', next }
  }
}

/**
 * C2-H-178, C2-H-216: each run of definitions of the after tree as one step that holds them as a document, so render
 * writes one template. It stands at the first definition and is marked as that one is. A deleted block parts no run.
 */
export function definitionRuns(steps: readonly Step<Node>[], included: ReadonlySet<Node> | undefined): Step<Node>[] {
  const out: Step<Node>[] = []
  let kind: Node['type'] | undefined
  let run: DocumentNode['children'] = []
  for (const step of withIncludedSnippets(steps)) {
    const { next } = step
    if (next === undefined || !inTemplate(next, included)) {
      out.push(step)
      if (next !== undefined) kind = undefined
      continue
    }
    if (next.type !== kind) {
      run = []
      out.push({ kind: step.kind === 'same' ? 'same' : 'new', next: { type: 'document', astVersion: '', children: run } })
    }
    // C2-H-215: the template of an included definition carries its scope.
    run.push(included?.has(next) === true ? { type: 'include', path: '', children: [next] } : next)
    kind = next.type
  }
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
