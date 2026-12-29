// What a write reports as lost, as the repair of its live text reads it.
import { type DocumentNode, type Node, nodeAt } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { holdsCommentOpener, Reported } from './write-live-constructs.ts'

/** `value` without the backslashes and blanks that its spelling can add. */
export function unescaped(value: string): string {
  return value.replaceAll(/[\\\s]+/gu, '')
}

/** Whether the report of the text `value` can go once its escapes stand: it lost a line feed or spells a comment. */
function keepsEscapes(value: string): boolean {
  return value.includes('\n') || holdsCommentOpener(value)
}

/** The key of `node`, or its value, where a report names the node or that field. */
export function lostText(node: Node, field: 'value' | null): string[] {
  if (field === null) return 'key' in node && node.key !== undefined ? [unescaped(node.key)] : []
  if (!('value' in node) || (node.type === 'text' && keepsEscapes(node.value))) return []
  return [unescaped(String(node.value))]
}

/** What a write reports as lost. */
export interface Losses {
  /** The value or the key of each node with a report. */
  texts: readonly string[]
  reported: Reported
}

/** The nearest node of `path` with the rest of the path behind it. */
function hostAt(document: DocumentNode, path: string): [Node, string] {
  for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) {
    const node = nodeAt(document, path.slice(0, end))
    if (node !== null) return [node, path.slice(end + 1)]
  }
  return [document, path.slice(1)]
}

export function lossesOf(document: DocumentNode, diagnostics: readonly Diagnostic[], hasMore: boolean): Losses {
  const reported = new Reported(hasMore)
  const texts = diagnostics.flatMap(({ path }) => {
    if (path === undefined) return []
    const [node, step] = hostAt(document, path)
    reported.add(node, step === '' ? undefined : step)
    return step === '' || step === 'value' ? lostText(node, step === '' ? null : step) : []
  })
  return { texts, reported }
}
