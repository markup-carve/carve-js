// `flatten` and `carve flatten`: one Carve file with every include expanded in place. An engine feature, outside the
// specification (C2-T-003); C2-N-005 keeps `fmt` from expanding, so this is the call that does.
import { pushAll } from './arrays.ts'
import { render } from './api.ts'
import { forEachSlot, isRecord, pointerToken, type DocumentNode, type IncludeNode, type Node } from './ast.ts'
import { write } from './write.ts'
import { leadingIncludedFrontmatter } from './frontmatter-origin.ts'

/**
 * The children of each expanded include in its place, recursively; only its line-1 frontmatter goes.
 * An include that did not expand has no `children` and stays, so it is written as its directive.
 */
function includedBody(node: IncludeNode): readonly Node[] {
  const children = node.children ?? []
  const first = children[0]
  if (first?.type !== 'frontmatter') return children
  // The parser records line-1 provenance even when the public tree omits positions.
  const leading = first.pos?.startLine === 1 || leadingIncludedFrontmatter.has(first)
  return leading ? children.slice(1) : children
}

function spliced(nodes: readonly Node[], extensions: DocumentNode['extensions']): Node[] {
  const result: Node[] = []
  for (const node of nodes) {
    if (node.type === 'include' && node.children !== undefined) pushAll(result, spliced(includedBody(node), extensions))
    else result.push(withSplicedSlots(node, extensions))
  }
  return result
}

/** Copy only the objects and arrays on a declared slot's pointer path. */
function replacePath(value: unknown, path: readonly string[], replacement: Node | Node[]): unknown {
  if (path.length === 0) return replacement
  const [key, ...rest] = path
  if (key === undefined) return replacement
  if (Array.isArray(value)) {
    const index = Number(key)
    const copy = value.slice()
    copy[index] = replacePath(value[index], rest, replacement)
    return copy
  }
  if (!isRecord(value)) return value
  return { ...value, [key]: replacePath(value[key], rest, replacement) }
}

function sameNodes(before: readonly Node[], after: readonly Node[]): boolean {
  return before.length === after.length && before.every((node, index) => node === after[index])
}

function withSplicedSlots(node: Node, extensions: DocumentNode['extensions']): Node {
  let copy: Node = node
  forEachSlot(node, (children, step, single) => {
    const expanded = spliced(children, extensions)
    if (sameNodes(children, expanded)) return
    if (single && expanded.length !== 1) return
    const replacement = single ? expanded[0] : expanded
    if (replacement === undefined) return
    const path = step.split('/').map(pointerToken)
    copy = replacePath(copy, path, replacement) as Node
  }, undefined, extensions)
  return copy
}

export interface Flattened {
  source: string
  /** The flattened source renders as the expanded tree does. */
  same: boolean
}

/**
 * The expanded tree written as one file. Keys that two files define each once are scoped per file
 * (C2-N-054, C2-N-055) and meet in one scope here, so the caller learns whether the render held.
 */
export function flatten(document: DocumentNode): Flattened {
  const tree = { ...withSplicedSlots(document, document.extensions) } as DocumentNode
  delete (tree as { stages?: unknown }).stages
  const source = write(tree)
  return { source, same: render(source) === render(document) }
}
