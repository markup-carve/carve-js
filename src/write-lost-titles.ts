// C2-W-040, C2-W-117: a title that no opener line holds is left out and reported. The comparison with the parse stops at such a
// title, so the tree is written again with a short title in its place, and the text below keeps its escapes.
import type { AdmonitionNode, DirectiveNode, DivNode, DocumentNode, Node } from './ast.ts'
import { nodeAt } from './ast.ts'
import { type Diagnostic, inDocumentOrder } from './diagnostics.ts'
import { combineStats } from './write-code-line-feed.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { FIRST_PRIVATE, unusedCharacter } from './write-stray-code.ts'
import type { WriteOptions, WriteOutput, WriterStats } from './write.ts'

const TITLE = '/title'

/** The path of a line feed in an attribute value, the only loss that a budget drops. */
const KEY_VALUE = /\/attrs\/keyValues\/\d+\/1$/u

const keyOf = ({ code, path }: Diagnostic): string => `${code} ${path}`

type Written = { output: WriteOutput, stats: WriterStats }

type Titled = DivNode | AdmonitionNode | DirectiveNode

function isTitled(node: Node | null): node is Titled {
  return (node?.type === 'div' || node?.type === 'admonition' || node?.type === 'directive') && node.title !== undefined
}

/** The paths of the titles that a write of `document` with these `diagnostics` left out. */
export function lostTitles(document: DocumentNode, diagnostics: readonly Diagnostic[]): Set<string> {
  return new Set(diagnostics.flatMap(({ code, path }) =>
    code === 'field-unspellable' && path?.endsWith(TITLE) === true && isTitled(nodeAt(document, path.slice(0, -TITLE.length)))
      ? [path] : []))
}

/** A copy of `document` with the text `mark` as each of `titles`. */
function withMarks(document: DocumentNode, titles: ReadonlySet<string>, mark: string): DocumentNode {
  const copy = copySlotTree(document)
  for (const path of titles) {
    const node = nodeAt(copy, path.slice(0, -TITLE.length))
    if (isTitled(node)) node.title = [{ type: 'text', value: mark }]
  }
  return copy
}

/** Whether `path` leads to one of `titles` or into it. */
function isInTitle(path: string, titles: ReadonlySet<string>): boolean {
  for (let end = path.indexOf('/', 1); end >= 0; end = path.indexOf('/', end + 1)) if (titles.has(path.slice(0, end))) return true
  return titles.has(path)
}

function withoutTitleFacts(options: WriteOptions | undefined, titles: ReadonlySet<string>): WriteOptions | undefined {
  const layout = options?.layout
  if (layout === undefined) return options
  return { ...options, layout: { ...layout, nodes: layout.nodes.filter(({ path }) => !isInTitle(path, titles)) } }
}

/**
 * Writes `document` with `write`, and once more where that left out a title. A character that is no markup stands for the
 * title then, so the opener keeps the form that it has beside a title, and the character is taken out of the source.
 */
export function withoutLostTitles(document: DocumentNode, options: WriteOptions | undefined,
  write: (document: DocumentNode, options: WriteOptions | undefined) => Written): Written {
  const first = write(document, options)
  const titles = lostTitles(document, first.output.diagnostics)
  if (titles.size === 0) return first
  const mark = unusedCharacter(first.output.source, FIRST_PRIVATE)
  const second = write(withMarks(document, titles, mark), withoutTitleFacts(options, titles))
  const parts = second.output.source.split(` "${mark}"`)
  if (parts.length !== titles.size + 1) return first
  const inTitles = first.output.diagnostics.filter(({ path = '' }) => isInTitle(path, titles))
  const ranks = new Map(first.output.diagnostics.map((entry, at) => [keyOf(entry), at]))
  const rankOf = (entry: Diagnostic): number => ranks.get(keyOf(entry)) ?? ranks.size
  // C2-W-158: the losses of one node keep the order of the first write.
  const merged = [...second.output.diagnostics, ...inTitles].sort((a, b) => rankOf(a) - rankOf(b))
  const diagnostics = inDocumentOrder(document, merged)
  const stats = combineStats([first.stats, second.stats])
  // Only the first write counts the dropped losses in the titles. The second one keeps some of those that the first dropped.
  const { droppedLosses } = first.stats
  if (droppedLosses !== undefined) {
    const regained = merged.filter((entry) => !ranks.has(keyOf(entry)) && KEY_VALUE.test(entry.path ?? '')).length
    stats.droppedLosses = Math.max(0, droppedLosses - regained)
  }
  return { output: { ...second.output, source: parts.join(''), diagnostics }, stats }
}
