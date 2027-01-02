// `flatten` and `carve flatten`: one Carve file with every include expanded in place. An engine feature, outside the
// specification (C2-T-003); C2-N-005 keeps `fmt` from expanding, so this is the call that does.
import { pushAll } from './arrays.ts'
import { render } from './api.ts'
import { forEachSlot, isRecord, pointerToken, type DocumentNode, type IncludeNode, type Node } from './ast.ts'
import { write } from './write.ts'
import { type NestedWriter, writeNested } from './nested-writer.ts'
import { BLOCKS, DOCUMENT_CHILDREN } from './ast-validate-schema.ts'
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

/** Copy only the objects and arrays on a declared slot's pointer path. */
function replacePath(value: unknown, path: readonly string[], replacement: Node | readonly Node[]): unknown {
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

/** C2-A-049, C2-A-052, C2-A-220: the children of a document or an include that no container holds. */
const TOP_LEVEL_ONLY: ReadonlySet<string> = new Set(DOCUMENT_CHILDREN.filter((type) => !BLOCKS.includes(type)))

/** A list to splice. `moved` takes what has to leave the container around it, and is null at the top level. */
interface Spliced { nodes: readonly Node[], moved: Node[] | null }

type Splicer = NestedWriter<Spliced, readonly Node[]>

/**
 * The nodes of one list with every expanded include replaced. C2-T-047: a definition that leaves a container stands
 * directly after the outermost block, in the order of the expanded tree. A chain of includes is deeper than the call stack.
 */
function* splicedList({ nodes, moved }: Spliced, extensions: DocumentNode['extensions']): Splicer {
  const result: Node[] = []
  for (const node of nodes) {
    if (node.type === 'include' && node.children !== undefined) {
      pushAll(result, yield { nodes: includedBody(node), moved })
      continue
    }
    const target = moved !== null && TOP_LEVEL_ONLY.has(node.type) ? moved : result
    const inner = moved === null || target === moved ? [] : moved
    target.push(yield* withSplicedSlots(node, inner, extensions))
    if (inner !== moved) pushAll(target, inner)
  }
  return result
}

/**
 * What stands in a slot whose include left nothing there, as when it held only definitions. A cell has at least one child
 * (C2-A-091), and the source of an item, a description or a note spells an empty body as a comment (C2-W-057).
 */
function slotContent(node: Node, expanded: readonly Node[]): readonly Node[] {
  if (expanded.length > 0) return [...expanded]
  const { type } = node
  if (type === 'table_cell') return [{ type: 'cell_paragraph', children: [] }]
  if (type === 'list_item' || type === 'definition_description') return [{ type: 'comment', form: 'line', value: '' }]
  return type === 'footnote' ? [{ type: 'paragraph', children: [{ type: 'comment', form: 'braced', value: '' }] }] : []
}

/** `node` with `expanded` in place of the content of one slot, or null where the slot cannot hold it. */
function withSlot(node: Node, step: string, single: boolean, expanded: readonly Node[]): Node | null {
  const replacement = single ? expanded[0] : slotContent(node, expanded)
  if (replacement === undefined || (single && expanded.length !== 1)) return null
  return replacePath(node, step.split('/').map(pointerToken), replacement) as Node
}

/** What a definition defines, or the whole text of a metadata block. */
function definedName(node: Node): string {
  const name = 'key' in node ? node.key : 'name' in node ? node.name : node.type === 'frontmatter' ? [node.format, node.value] : ''
  return JSON.stringify([node.type, name])
}

/**
 * The definitions of `added` past those that `known` holds too. They go by name, since the fallback holds the core form of
 * an extension in them.
 */
function notAmong(known: readonly Node[], added: readonly Node[]): readonly Node[] {
  const counts = new Map<string, number>()
  for (const node of known) counts.set(definedName(node), (counts.get(definedName(node)) ?? 0) + 1)
  return added.filter((node) => {
    const name = definedName(node)
    const left = counts.get(name) ?? 0
    counts.set(name, left - 1)
    return left <= 0
  })
}

function* withSplicedSlots(
  node: Node, moved: Node[], extensions: DocumentNode['extensions'],
): Generator<Spliced, Node, readonly Node[]> {
  const slots: { children: readonly Node[], step: string, single: boolean }[] = []
  forEachSlot(node, (children, step, single) => { slots.push({ children, step, single }) }, undefined, extensions)
  const before = moved.length
  let copy: Node = node
  for (const { children, step, single } of slots) {
    // Only these two can go unused; a list for every level would be copied once per level.
    const own = single || step === 'fallback' ? [] : moved
    const expanded = yield { nodes: children, moved: node.type === 'document' ? null : own }
    const changed = sameNodes(children, expanded) ? null : withSlot(copy, step, single, expanded)
    if (changed === null) continue
    copy = changed
    // The fallback of an extension repeats the content of its slots, and may hold more.
    if (own !== moved) pushAll(moved, step === 'fallback' ? notAmong(moved.slice(before), own) : own)
  }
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
  const [spliced] = writeNested<Spliced, readonly Node[]>({ nodes: [document], moved: null },
    (slot) => splicedList(slot, document.extensions))
  const tree = { ...spliced } as DocumentNode
  delete (tree as { stages?: unknown }).stages
  const source = write(tree)
  return { source, same: render(source) === render(document) }
}
