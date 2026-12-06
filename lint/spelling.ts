import { type Rule } from './types.ts'

// C2-W-163: hand-written in lint/plus.ts, which needs the plus forms of the block pass.
export const LINE_RULES: readonly Rule[] = [{ id: 'deprecated-continuation-marker', lines: true }]
