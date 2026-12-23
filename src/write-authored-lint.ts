// C2-W-146 for a group that only its authored lines keep (C2-W-088). No write of the tree gives those lines, so the escapes
// go into them directly, and each round has to read back.
import { createLayoutTrace } from './layout.ts'
import type { Node } from './ast.ts'
import { lintCandidates, sourceRequests } from './write-lint.ts'
import { parseRecovery } from './write-readback.ts'
import type { Writer } from './write-state.ts'
import { ESCAPE_MARK } from './write-tables.ts'

/** Each round can expose another mark; more than this many leave the rest as authored. */
const MAX_ROUNDS = 8

/** Handed in, since the modules of these checks import the caller. */
interface Readback {
  isExhausted: () => boolean
  holds: () => boolean
}

export function escapeAuthoredLines(w: Writer, group: readonly Node[], first: boolean, { isExhausted, holds }: Readback): void {
  const lead = first ? '' : '\n'
  for (let round = 0; round < MAX_ROUNDS && !isExhausted(); round++) {
    const source = `${lead}${w.lines.join('\n')}\n`
    const { pairs, text } = lintCandidates(source, group, w.escapes)
    if (!pairs && !text) return
    const trace = createLayoutTrace()
    const asked = sourceRequests(source, parseRecovery(w, source, trace), group, trace)
    if (asked.length === 0) return
    const { lines } = w
    w.lines = withEscapes(source, asked).slice(lead.length, -1).split('\n')
    if (holds()) continue
    w.lines = lines
    return
  }
}

function withEscapes(source: string, offsets: readonly number[]): string {
  let out = ''
  let from = 0
  for (const at of offsets) {
    out += source.slice(from, at) + ESCAPE_MARK
    from = at
  }
  return out + source.slice(from)
}
