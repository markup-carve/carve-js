import type { Node } from './ast.ts'
import type { Check } from './write-check.ts'
import type { Writer } from './write-state.ts'

/** A later round can place the blank when no other escape or form was asked for. */
export function stageBInitialBlank(w: Pick<Writer, 'lines' | 'parsed' | 'losses'>,
  bare: Check, group: readonly Node[], lossStart: number): boolean {
  if (group[0]?.type === 'paragraph' && w.lines[0]?.charCodeAt(0) === 0xfeff) return true
  return group[0]?.type === 'paragraph' && w.parsed?.children[0]?.type !== 'paragraph' &&
    w.losses.entries.length === lossStart && bare.losses.length > 0 &&
    bare.losses.every(([, field]) => field === null) && bare.escapes.length === 0 &&
    bare.forms.length === 0 && bare.constructs.size === 0
}
