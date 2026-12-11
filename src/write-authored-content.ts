// Whitespace in source-backed leaf content used by the writer's repair fallback.
import { childNodes, type Node } from './ast.ts'

/** The nonquote host indentation before the first inline node of a leaf. */
export function authoredContentIndent(source: Uint8Array, from: number, prefix: string, quotes: RegExp | null): number {
  if (prefix !== '') return 0
  const start = source.lastIndexOf(0x0a, from - 1) + 1
  const leading = new TextDecoder().decode(source.subarray(start, from))
  return leading.length - (quotes?.exec(leading)?.[0].length ?? 0)
}

/** Source lines inside a braced comment whose canonical closer needs its leading space. */
function bracedCommentContinuationLines(nodes: readonly Node[]): Set<number> {
  const lines = new Set<number>()
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'comment' && node.form === 'braced' && node.value.includes('\n') && node.pos !== undefined) {
      for (let line = node.pos.startLine + 1; line <= node.pos.endLine; line++) lines.add(line)
    }
    pending.push(...childNodes(node))
  }
  return lines
}

/** C2-W-022, C2-W-024, C2-W-059: trim line ends and remove only container indentation after a comment's break. */
export function normalizeAuthoredContent(text: string, children: readonly Node[], leaf: Node,
  contentIndent: number): string {
  const lines = text.replace(/(\\*)[ \t]+\n/gu, (_, slashes: string) =>
    slashes.length % 2 === 0 ? `${slashes}\n` : `${slashes} \n`).split('\n')
  const continuation = bracedCommentContinuationLines(children)
  const firstLine = children[0]?.pos?.startLine ?? leaf.pos?.startLine ?? 1
  const indent = new RegExp(`^[ \t]{0,${contentIndent}}`, 'u')
  return lines.map((line, index) => {
    if (index === 0) return line
    if (!continuation.has(firstLine + index)) return line.replace(/^[ \t]+/u, '')
    return line.replace(indent, '')
  }).join('\n')
}
