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
    let scope = this.#scopes.get(include)
    if (scope === undefined) {
      scope = include === null ? this.#within(this.#document, NO_SCOPE) : this.#within(include, this.of(this.#around.get(include) ?? null))
      this.#scopes.set(include, scope)
    }
    return scope
  }

  /** The definitions of `file` over `outer`, or `outer` itself for a file without any. */
  #within(file: DocumentNode | IncludeNode, outer: SourceScope): SourceScope {
    const linkKeys = new Set<string>()
    const abbreviations = new Map<string, string>()
    for (const node of file.children ?? []) {
      if (node.type === 'link_reference_definition') linkKeys.add(node.key)
      // C2-B-085: the first definition of a term wins.
      else if (node.type === 'abbreviation_def' && !abbreviations.has(node.key)) abbreviations.set(node.key, node.expansion)
    }
    return {
      linkKeys: linkKeys.size === 0 ? outer.linkKeys : new Set([...outer.linkKeys, ...linkKeys]),
      abbreviations: abbreviations.size === 0 ? outer.abbreviations : new Map([...outer.abbreviations, ...abbreviations]),
    }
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
