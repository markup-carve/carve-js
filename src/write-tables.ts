// Generated from data/conformance/writer-escape-tables.json
// by scripts/generate-writer-tables.ts. Do not edit.

import { OPENER_KINDS_A } from './write-opener-tables-a.ts'
import { OPENER_KINDS_B } from './write-opener-tables-b.ts'
export { REPAIR_PROCEDURE, REPAIR_CASES, REPAIR_FALLBACK } from './write-repair-tables.ts'

/** C2-W-093 to C2-W-098: 1 where an ASCII code can start an inline construct, the reader rules of C2-I behind it. */
export const INLINE_TRIGGERS: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 1,
  1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0,
]

/** C2-W-092: 1 where an ASCII code can start a block opener at the start of a content line. */
export const LINE_TRIGGERS: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0,
]

/** C2-W-095: the sources of smart punctuation that the reader replaces (C2-I-104 to C2-I-117). */
export const SMART_SOURCES: readonly string[] = [
  "!=", "\"", "'", "(tm)", "+-", "--", "---", "--->", "-->", "...", "<--", "<---", "<--->", "<-->", "<->", "<=", "<==", "<===", "<===>",
  "<==>", "<=>", "===>", "==>", ">=",
]

export const BRACED_CLOSER_MARKS = "*+,-/=^_~"
export const ORDERED_DELIMITERS = ")."

/** Parser-linked opener predicates, with escape placement, from the pinned specification. */
export const OPENER_KINDS = [...OPENER_KINDS_A, ...OPENER_KINDS_B]
