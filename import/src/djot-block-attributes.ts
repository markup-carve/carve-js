// carve#7402: a Djot block attribute group applies only to a block in its own container; the parser patch drops a
// group that a container close, a blank line or the end of the input leaves pending, and each one is a loss here.
import { utf8Length } from '../../src/positions.ts'
import type { ImportDiagnostic } from './kit.ts'

const MESSAGE = 'Block attributes have no following block in their container; dropped.'

/**
 * One `import-attribute-dropped` entry per dropped group, from its `{` to the end of that line, in source order. A
 * group the footnote definition loss already reports at the same offset is left out.
 */
export function djotBlockAttributeLosses(input: string, offsets: readonly number[],
  reported: readonly ImportDiagnostic[] = []): ImportDiagnostic[] {
  const taken = new Set(reported.map(entry => entry.range?.startOffset))
  const out: ImportDiagnostic[] = []
  let line = 1
  let lineStart = 0
  let char = 0
  let byte = 0
  const bytes = (at: number): number => {
    byte += utf8Length(input.slice(char, at))
    char = at
    return byte
  }
  for (const offset of offsets) {
    for (let next = input.indexOf('\n', lineStart); next !== -1 && next < offset; next = input.indexOf('\n', lineStart)) {
      line++
      lineStart = next + 1
    }
    let end = input.indexOf('\n', offset)
    if (end === -1) end = input.length
    if (end > offset && input[end - 1] === '\r') end--
    const startOffset = bytes(offset)
    const endOffset = bytes(end)
    if (taken.has(startOffset)) continue
    out.push({ code: 'import-attribute-dropped', severity: 'warning', channel: 'render-loss', message: MESSAGE,
      foreignType: 'block_attributes', sourceLine: line, fidelity: 'dropped', confidence: 'exact',
      range: { startOffset, endOffset } })
  }
  return out
}
