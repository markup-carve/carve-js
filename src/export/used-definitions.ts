// Which link reference definitions a link or an image of the document uses; an export writes the others as they stand.
import type { LinkReferenceDefinitionNode, Node } from '../ast.ts'
import { COPY_SCOPE } from '../snippet-marks.ts'
import { type Exporter, isUnresolved } from './common.ts'
import { writtenLists } from './note-labels.ts'

interface Reference { node: Node, key: string, scope: FileScope }

interface FileScope {
  outer: FileScope | undefined
  /** The first definition of each key. */
  definitions: Map<string, LinkReferenceDefinitionNode>
}

/**
 * The used definitions of a document with included files. Each file can define one key, so a definition counts by its
 * node and not by its key (C2-N-054). The walk reads the content of an extension that the export writes.
 */
export class UsedDefinitions {
  private readonly used = new Set<LinkReferenceDefinitionNode>()
  /** For each definition the first one of its key and file, which a later one goes with. */
  private readonly first = new Map<LinkReferenceDefinitionNode, LinkReferenceDefinitionNode>()
  private readonly files = new Map<Node, FileScope>()

  constructor(x: Exporter) {
    for (const { node, key, scope } of this.references(x)) {
      const definition = lookUp(scope, key) ?? x.resolution.definitionOf.get(node)
      if (definition !== undefined) this.used.add(definition)
    }
  }

  has(definition: LinkReferenceDefinitionNode): boolean {
    return this.used.has(this.first.get(definition) ?? definition)
  }

  /** The resolved references, each with the file it reads. */
  private references(x: Exporter): Reference[] {
    const { document } = x
    const references: Reference[] = []
    const top = this.file(document, document.children)
    const pending: { node: Node, outer: FileScope }[] = document.children.map((node) => ({ node, outer: top }))
    for (let place = pending.pop(); place !== undefined; place = pending.pop()) {
      const { node } = place
      const scope = this.scopeOf(node, place.outer, top)
      if ((node.type === 'link' || node.type === 'image') && node.key !== undefined && !isUnresolved(node)) {
        references.push({ node, key: node.key, scope })
      }
      for (const child of nodesBelow(x, node)) pending.push({ node: child, outer: scope })
    }
    return references
  }

  private scopeOf(node: Node, around: FileScope, top: FileScope): FileScope {
    const origin = COPY_SCOPE.get(node)
    // C2-N-092: a snippet copy reads the file of its definition, whose include may stand behind it.
    const outer = origin === undefined ? around : origin === null ? top : this.file(origin, origin.children ?? [])
    if (node.type !== 'include' || node.children === undefined) return outer
    const scope = this.file(node, node.children)
    scope.outer = outer
    return scope
  }

  private file(file: Node, children: readonly Node[]): FileScope {
    const known = this.files.get(file)
    if (known !== undefined) return known
    const definitions = new Map<string, LinkReferenceDefinitionNode>()
    for (const child of children) {
      if (child.type !== 'link_reference_definition') continue
      const first = definitions.get(child.key) ?? child
      definitions.set(child.key, first)
      this.first.set(child, first)
    }
    const scope = { outer: undefined, definitions }
    this.files.set(file, scope)
    return scope
  }
}

/** The definition a key finds from a file outwards; a reference that finds none leads to a heading. */
function lookUp(from: FileScope, key: string): LinkReferenceDefinitionNode | undefined {
  for (let scope: FileScope | undefined = from; scope !== undefined; scope = scope.outer) {
    const definition = scope.definitions.get(key)
    if (definition !== undefined) return definition
  }
  return undefined
}

function nodesBelow(x: Exporter, node: Node): readonly Node[] {
  return node.type === 'snippet_definition' ? node.children : writtenLists(x, node).flat()
}
