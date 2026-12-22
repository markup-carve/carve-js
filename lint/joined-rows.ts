import type { TextNode } from '../src/ast.ts'
import { sourceNode } from '../src/ast.ts'
import type { TextPiece } from '../src/joined-text.ts'
import type { LintContext } from './types.ts'

/** The lines of a pipe table row that a continuation row joined: it has no position (C2-A-158), so its layout gives them. */
export function joinedRowLines(path: string, context: LintContext): { startLine: number, endLine: number } | undefined {
  const layout = context.layouts.get(path)
  if (layout?.continuationLines === undefined) return undefined
  const { chars, offsetLines } = context
  return { startLine: offsetLines[chars[layout.startOffset] ?? 0] ?? 1, endLine: offsetLines[chars[layout.endOffset] ?? 0] ?? 1 }
}

/** The source pieces of a text that continuation rows joined (C2-B-184), each one text run of its own (C2-W-140). */
export function joinedPieces(node: TextNode, context: LintContext): readonly TextPiece[] {
  return context.joined?.get(sourceNode(node)) ?? []
}

/** Whether a line holds only a comment, which is no line of the row around it (C2-B-175). */
export function commentLine(index: number, context: LintContext): boolean {
  const line = context.lines[index]
  return line !== undefined && /^[ \t>]*%%/.test(context.source.slice(line.start, line.end))
}
