// C2-W-006: which inline source forms the written text of the whole output does not give back.
import { type DocumentNode, type InlineExtensionNode, isInlineParent, type Node, nodeAt } from './ast.ts'
import { readCore } from './core-read.ts'
import { type Diagnostic, placeOf, walkPlaces } from './diagnostics.ts'
import { braceBlock } from './write-attributes.ts'
import { hasInlineSource } from './write-source-places.ts'
import { holdsFallback } from './write-state.ts'
import type { WriteOutput } from './write.ts'

function count(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

function writtenForm(node: InlineExtensionNode): string {
  return `:${node.source?.name ?? ''}[${node.source?.body ?? ''}]${braceBlock(node)}`
}

/** The inline extensions that `text` holds, as they are written there, with their number. */
function formsIn(text: string): Map<string, number> {
  const forms = new Map<string, number>()
  const bytes = new TextEncoder().encode(text)
  const decoder = new TextDecoder()
  walkPlaces(readCore(text), ({ node }) => {
    if (node.type === 'inline_extension' && node.pos !== undefined) {
      count(forms, decoder.decode(bytes.subarray(node.pos.startOffset, node.pos.endOffset)))
    }
  })
  return forms
}

/** The source forms that the text of a write gives back fewer times than its tree holds them. */
class MissingForms {
  private readonly read: Map<string, number>
  private readonly wanted = new Map<string, number>()

  constructor(document: DocumentNode, text: string, refused: ReadonlySet<string>) {
    this.read = formsIn(text)
    walkPlaces(document, (frame, ordinal) => {
      if (hasInlineSource(frame.node) && !refused.has(placeOf(frame, ordinal).pointer)) count(this.wanted, writtenForm(frame.node))
    })
  }

  has(node: InlineExtensionNode): boolean {
    const form = writtenForm(node)
    return (this.read.get(form) ?? 0) < (this.wanted.get(form) ?? 0)
  }
}

/** Whether an extension with an inline source stands at `path`. */
export function isInlineSourceAt(document: DocumentNode, path: string): boolean {
  const node = nodeAt(document, path)
  return node !== null && hasInlineSource(node)
}

/** The path of the leaf block that holds the inline content at `path`. */
function leafPath(document: DocumentNode, path: string): string {
  for (let end = path.indexOf('/', 1); end > 0; end = path.indexOf('/', end + 1)) {
    const node = nodeAt(document, path.slice(0, end))
    if (node !== null && isInlineParent(node)) return path.slice(0, end)
  }
  return path
}

interface Loss {
  path: string
  node: Node
  /** The fallback of the node stands in the text. */
  fallback: boolean
}

function losses(document: DocumentNode, diagnostics: readonly Diagnostic[], refused: ReadonlySet<string>): Loss[] {
  return diagnostics.flatMap((entry) => {
    if (entry.code !== 'structure-unspellable' || entry.path === undefined || refused.has(entry.path)) return []
    const node = nodeAt(document, entry.path)
    return node === null ? [] : [{ path: entry.path, node, fallback: holdsFallback(entry) }]
  })
}

/** The first source of each leaf that the text does not hold. A lost sibling can shift the comparison onto one that it holds. */
function firstMissing(document: DocumentNode, text: string, found: readonly Loss[], refused: ReadonlySet<string>): string[] {
  const missing = new MissingForms(document, text, refused)
  const first = new Map<string, string>()
  for (const { path, node } of found) {
    if (!hasInlineSource(node) || !missing.has(node)) continue
    const leaf = leafPath(document, path)
    if (!first.has(leaf)) first.set(leaf, path)
  }
  return [...first.values()]
}

/**
 * The places of the inline sources outside `refused` that the written text does not give back. A fallback shifts the
 * comparison of what follows it, so the sources that do not read back alone go before those that fail at their place.
 */
export function unreadSources(document: DocumentNode, { source, diagnostics }: WriteOutput, refused: ReadonlySet<string>): string[] {
  const lost = losses(document, diagnostics, refused)
  const inline = lost.filter(({ node }) => hasInlineSource(node))
  if (inline.length === 0) return []
  const alone = inline.filter(({ fallback }) => fallback).map(({ path }) => path)
  const unread = alone.length > 0 ? alone : firstMissing(document, source, inline, refused)
  // A lost block is walked into only when its fallback is written again for an inline source.
  return unread.length === 0 ? unread
    : [...unread, ...lost.flatMap(({ path, node, fallback }) => fallback && !hasInlineSource(node) ? [path] : [])]
}
