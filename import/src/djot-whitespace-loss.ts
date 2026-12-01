import type { ImportDiagnostic } from './kit.ts'

/** A source with no attributes or space before a line feed cannot hold an unspellable Djot break run. */
export function mayLoseDjotWhitespace(input: string): boolean {
  return input.includes('{') || /[ \t][\r\n]/u.test(input)
}

/** Inspect one child list while the existing Djot tree walk visits its parent. */
export function reportDjotWhitespaceLosses(children: readonly unknown[], losses: ImportDiagnostic[], blockEdges: boolean): void {
  for (let at = 0; at < children.length;) {
    if (tag(children[at]) !== 'soft_break') { at++; continue }
    const start = at
    while (tag(children[at]) === 'soft_break') at++
    const message = breakLossMessage(children, start, at, blockEdges)
    if (message === undefined) continue
    losses.push({ code: 'import-whitespace-normalized', severity: 'hint', channel: 'render-loss',
      foreignType: 'djot', message })
  }
}

function breakLossMessage(children: readonly unknown[], start: number, end: number, blockEdges: boolean): string | undefined {
  const previous = children[start - 1]
  if (tag(previous) === 'str' && /[ \t]$/u.test((previous as { text: string }).text)) {
    return 'Djot plain space before a soft break removed'
  }
  if (blockEdges && start === 0) return 'Djot leading soft break removed'
  if (end > start + 1) return 'Djot extra soft break removed'
  if (blockEdges && end === children.length) return 'Djot trailing soft break removed'
  return undefined
}

function tag(value: unknown): unknown {
  return value !== null && typeof value === 'object' ? (value as { tag?: unknown }).tag : undefined
}
