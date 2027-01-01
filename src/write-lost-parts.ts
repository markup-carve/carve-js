// C2-W-117: what no source gives back wherever it stands, by its shape alone. The comparison with the parse can stop in
// front of it, or name another loss beside it.
import { type DocumentNode, forEachSlot, isBreak, isInlineParent, type Node } from './ast.ts'
import { inlineContent } from './ast-blocks.ts'
import type { Diagnostic } from './diagnostics.ts'
import { writesSlotOf } from './write-code-runs.ts'

/** Whether the line stands in a line comment behind the source of a node, or undefined where the node leaves that as it was. */
type LineState = boolean | undefined

/** The state behind `node`, by the last break, line feed or line comment in it. `known` keeps the answers of the nodes below. */
function stateBehind(node: Node, known: Map<Node, LineState>): LineState {
  if (known.has(node)) return known.get(node)
  const value = 'value' in node ? node.value : node.type === 'image' ? node.alt : node.type === 'citation_group' ? node.raw : undefined
  let state: LineState
  if (node.type === 'comment' && node.form === 'line') state = true
  else if (isBreak(node) || typeof value === 'string' && value.includes('\n')) state = false
  forEachSlot(node, (children, step) => {
    if (writesSlotOf(node, step)) for (const child of children) state = stateBehind(child, known) ?? state
  })
  known.set(node, state)
  return state
}

/** The indexes of the braced comments of `nodes` that stand on the line of a line comment, which takes them in. */
function takenIn(nodes: readonly Node[], known: Map<Node, LineState>): Set<number> {
  const found = new Set<number>()
  let inComment = false
  nodes.forEach((node, at) => {
    if (inComment && node.type === 'comment' && node.form === 'braced') found.add(at)
    inComment = stateBehind(node, known) ?? inComment
  })
  return found
}

/**
 * The source of a sign that reads the same whatever text stands beside it, or nothing for an empty text. The side of a quote
 * depends on that text.
 */
function signSource(node: Node | undefined): string | undefined {
  if (node?.type === 'text' && node.value === '') return ''
  return node?.type === 'smart_punctuation' && !node.kind.endsWith('_quote') && node.kind !== 'apostrophe' ? node.source : undefined
}

/** The places and kinds of the signs in `source`. */
function signsIn(source: string): ReadonlySet<string> {
  const found = new Set<string>()
  let at = 0
  for (const node of inlineContent(source)) {
    if (node.type === 'smart_punctuation') found.add(`${at} ${node.kind}`)
    at += node.type === 'text' ? node.value.length : node.type === 'smart_punctuation' ? node.source.length : 0
  }
  return found
}

/** C2-I-115: the indexes of the signs of `nodes` that read as another one, as nothing stands between them and the next sign. */
function joinedSigns(nodes: readonly Node[], known: Map<string, ReadonlySet<string>>): number[] {
  const found: number[] = []
  for (let first = 0; first < nodes.length; first++) {
    let end = first
    let source = ''
    for (let sign = signSource(nodes[end]); sign !== undefined; sign = signSource(nodes[end])) {
      source += sign
      end++
    }
    if (end < first + 2) continue
    const signs = known.get(source) ?? signsIn(source)
    known.set(source, signs)
    for (let place = 0; first < end; first++) {
      const node = nodes[first]
      if (node?.type !== 'smart_punctuation') continue
      if (!signs.has(`${place} ${node.kind}`)) found.push(first)
      place += node.source.length
    }
  }
  return found
}

/** C2-I-093: the names that a symbol can have. */
const SYMBOL_NAME = /^[A-Za-z0-9+-](?:[\w+-]*[\w+])?$/u

/** C2-I-042: the source splits a class at a space or a tab; a line feed ends its attribute block (C2-W-117). */
const holdsSplitClass = (node: Node): boolean => node.attrs?.classes?.some((name) => /[ \t\n]/u.test(name)) === true

type Part = 'dir' | 'attrs' | null

/** The unspellable part of `node` itself: a field, null for all of it, and undefined where there is none. */
function lostPart(node: Node): Part | undefined {
  if (node.type === 'ruby' && node.pairs.length === 0) return null
  if (node.type === 'symbol' && !SYMBOL_NAME.test(node.name)) return null
  if (node.type === 'paragraph' && node.dir !== undefined) return 'dir'
  return holdsSplitClass(node) ? 'attrs' : undefined
}

/** The parts of `document` without a source that `diagnostics` do not name. The report of a lost block stands for those in it. */
export function unreportedParts(document: DocumentNode, diagnostics: readonly Diagnostic[]): Map<string, Part> {
  const found = new Map<string, Part>()
  if (diagnostics.length === 0) return found
  const own = new Set(diagnostics.map(({ path }) => path))
  const lost = new Set(diagnostics.flatMap(({ code, path }) => code === 'structure-unspellable' ? [path] : []))
  const known = new Map<Node, LineState>()
  const signs = new Map<string, ReadonlySet<string>>()
  const visit = (node: Node, path: string): void => {
    if (lost.has(path) && path !== '' && !isInlineParent(node)) return
    const part = lostPart(node)
    if (part !== undefined && !own.has(path) && (part === null || !own.has(`${path}/${part}`))) found.set(path, part)
    forEachSlot(node, (children, step, single) => {
      if (!writesSlotOf(node, step)) return
      const taken = own.has(path) ? undefined : takenIn(children, known)
      for (const at of joinedSigns(children, signs)) {
        const place = `${path}/${step}/${at}`
        if (!own.has(place) && !own.has(`${place}/kind`)) found.set(place, null)
      }
      children.forEach((child, at) => {
        const place = single ? `${path}/${step}` : `${path}/${step}/${at}`
        if (taken?.has(at) === true && !own.has(place)) found.set(place, null)
        visit(child, place)
      })
    }, undefined, document.extensions)
  }
  visit(document, '')
  return found
}
