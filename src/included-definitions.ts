// The definitions that an include brings into a container, which has no place for them in Carve source or in HTML.
import { pushReversed } from './arrays.ts'
import { type DocumentNode, forEachSlot, type Node, type SnippetDefinitionNode } from './ast.ts'

/** What a definition defines, or the whole text of a metadata block. */
function definedName(node: Node): string {
  const name = 'key' in node ? node.key : 'name' in node ? node.name : node.type === 'frontmatter' ? [node.format, node.value] : ''
  return JSON.stringify([node.type, name])
}

/**
 * The definitions of `added` past those that `known` holds too. They go by name, since the fallback holds the core form of
 * an extension in them.
 */
export function notAmong<T extends Node>(known: readonly Node[], added: readonly T[]): readonly T[] {
  const counts = new Map<string, number>()
  for (const node of known) counts.set(definedName(node), (counts.get(definedName(node)) ?? 0) + 1)
  return added.filter((node) => {
    const name = definedName(node)
    const left = counts.get(name) ?? 0
    counts.set(name, left - 1)
    return left <= 0
  })
}

/** The nodes no include stands inside. */
export const HOLDS_NO_INCLUDE: ReadonlySet<string> = new Set([
  'paragraph', 'heading', 'code_block', 'comment', 'raw_block', 'thematic_break', 'line_block', 'snippet_use',
  'cell_paragraph', 'link_reference_definition', 'abbreviation_def', 'citation_definition', 'frontmatter',
])

/** C2-H-216: the snippet definitions below `root`, which only an include brings there, in the order of the expanded tree. */
export function includedSnippets(root: Node, extensions?: DocumentNode['extensions']): readonly SnippetDefinitionNode[] {
  const found: SnippetDefinitionNode[] = []
  // A fallback repeats the content of its extension, and waits below it with the count of definitions before both.
  const pending: (Node | { fallback: readonly Node[], from: number })[] = [root]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if ('from' in next) {
      const own = next.fallback.flatMap((node) => includedSnippets(node, extensions))
      for (const node of notAmong(found.slice(next.from), own)) found.push(node)
      continue
    }
    if (next.type === 'snippet_definition') {
      found.push(next)
      continue
    }
    if (HOLDS_NO_INCLUDE.has(next.type)) continue
    const below: (typeof pending)[number][] = []
    forEachSlot(next, (children, step) => {
      if (step === 'fallback') below.push({ fallback: children, from: found.length })
      else for (const child of children) below.push(child)
    }, undefined, extensions)
    pushReversed(pending, below)
  }
  return found
}
