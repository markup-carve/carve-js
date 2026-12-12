import type { DocumentNode, Node } from './ast.ts'
import type { Check } from './write-check.ts'
import { compareGroup } from './write-repair-group.ts'
import type { Writer } from './write-state.ts'

/** C2-W-099: test a first paragraph below a blank line before later escape choices are made. */
export function tryFirstBlank(w: Writer, document: DocumentNode, group: readonly Node[], canParse: () => boolean): boolean {
  if (group[0]?.type !== 'paragraph' || w.parsed?.children[0]?.type === 'paragraph' || !canParse()) return false
  const parsed = w.parsed
  const below = compareGroup(w, document, group, false, true)
  if (below.readsBack) {
    w.blankFirst = true
    return true
  }
  w.parsed = parsed
  return false
}

/** A later round can place the blank when no other escape or form was asked for. */
export function stageBInitialBlank(w: Pick<Writer, 'lines' | 'parsed' | 'losses'>,
  bare: Check, group: readonly Node[], lossStart: number): boolean {
  if (group[0]?.type === 'paragraph' && w.lines[0]?.charCodeAt(0) === 0xfeff) return true
  return group[0]?.type === 'paragraph' && w.parsed?.children[0]?.type !== 'paragraph' &&
    w.losses.entries.length === lossStart && bare.losses.length > 0 &&
    bare.losses.every(([, field]) => field === null) && bare.escapes.length === 0 &&
    bare.forms.length === 0 && bare.constructs.size === 0
}
