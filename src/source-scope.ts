// What a document defines for the content of one of its nodes, where that content is written or read on its own.
import { type DocumentNode, forEachSlot, type IncludeNode, type Node } from './ast.ts'

export interface SourceScope {
  /** C2-I-098: the expansion of each term. */
  abbreviations: ReadonlyMap<string, string>
  linkKeys: ReadonlySet<string>
}

export const NO_SCOPE: SourceScope = { abbreviations: new Map(), linkKeys: new Set() }

/** The definitions the source of a copied extension is read with, for each file of an expanded tree. */
export class FileScopes {
  readonly #document: DocumentNode
  /** Each expanded include with the one around it, or null for one that the top-level document holds. */
  readonly #around: ReadonlyMap<IncludeNode, IncludeNode | null>
  readonly #scopes = new Map<IncludeNode | null, SourceScope>()

  constructor(document: DocumentNode, around: ReadonlyMap<IncludeNode, IncludeNode | null>) {
    this.#document = document
    this.#around = around
  }

  /** C2-N-054, C2-N-055: the definitions of the file of `include`, then those of each file further out. Null is the document. */
  of(include: IncludeNode | null): SourceScope {
    const known = this.#scopes.get(include)
    if (known !== undefined) return known
    const files: (IncludeNode | null)[] = []
    for (let file = include; file !== null; file = this.#around.get(file) ?? null) files.push(file)
    files.push(null)
    const linkKeys = new Set<string>()
    const abbreviations = new Map<string, string>()
    for (const file of files) {
      for (const node of (file ?? this.#document).children ?? []) {
        if (node.type === 'link_reference_definition') linkKeys.add(node.key)
        // C2-B-085: the first definition of a term wins.
        else if (node.type === 'abbreviation_def' && !abbreviations.has(node.key)) abbreviations.set(node.key, node.expansion)
      }
    }
    const scope = { linkKeys, abbreviations }
    this.#scopes.set(include, scope)
    return scope
  }
}

/** `scope` without what nothing reads, or NO_SCOPE itself, which the writer and the parser handle fastest. */
function narrowed(scope: SourceScope, terms: boolean, keys: boolean): SourceScope {
  if (!terms && !keys) return NO_SCOPE
  if (terms && keys) return scope
  return terms ? { abbreviations: scope.abbreviations, linkKeys: NO_SCOPE.linkKeys }
    : { abbreviations: NO_SCOPE.abbreviations, linkKeys: scope.linkKeys }
}

/** The part of `scope` that decides how `root` is written: the terms of an abbreviation, the keys of a bracket. */
export function scopeOfTree(root: Node, scope: SourceScope): SourceScope {
  if (scope.abbreviations.size === 0 && scope.linkKeys.size === 0) return NO_SCOPE
  let terms = false
  let keys = false
  const visit = (node: Node): void => {
    if (node.type === 'abbreviation') terms = true
    else if (node.type === 'text') keys ||= node.value.includes('[')
    else if (node.type === 'link' || node.type === 'image') keys ||= node.key !== undefined
    forEachSlot(node, (children) => { children.forEach(visit) })
  }
  visit(root)
  return narrowed(scope, terms && scope.abbreviations.size > 0, keys && scope.linkKeys.size > 0)
}

/** The part of `scope` that decides how `text` is read: the terms that are words of it, the keys where it holds a bracket. */
export function scopeOfText(text: string, scope: SourceScope): SourceScope {
  const terms = scope.abbreviations.size > 0 &&
    (text.match(/[A-Za-z0-9]+/g) ?? []).some((word) => scope.abbreviations.has(word))
  return narrowed(scope, terms, scope.linkKeys.size > 0 && text.includes('['))
}
