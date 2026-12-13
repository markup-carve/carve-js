import { type Event } from 'micromark-util-types'
import { byteOffsetTable, type ImportDiagnostic } from './kit.ts'

const TRAILING_SPACE = /[ \t]+$/u

/** carve#7851: the info string after a fence's language does not reach the tree, so each one is reported. */
export function fenceMetaLosses(events: readonly Event[], input: string, originalOffset: (at: number) => number):
  ImportDiagnostic[] {
  const losses: ImportDiagnostic[] = []
  let bytes: Uint32Array | undefined
  for (const [kind, token] of events) {
    if (kind !== 'enter' || token.type !== 'codeFencedFenceMeta') continue
    const start = originalOffset(token.start.offset)
    const end = start + input.slice(start, originalOffset(token.end.offset)).replace(TRAILING_SPACE, '').length
    if (end === start) continue
    bytes ??= byteOffsetTable(input)
    losses.push({ code: 'import-attribute-dropped', severity: 'warning', channel: 'render-loss',
      message: 'Code fence info after the language dropped', foreignType: 'codeFencedFenceMeta',
      sourceLine: token.start.line, fidelity: 'dropped', confidence: 'exact',
      range: { startOffset: bytes[start] ?? start, endOffset: bytes[end] ?? end } })
  }
  return losses
}

