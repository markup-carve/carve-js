// Writes a group again with the brackets of its quoted attributes left bare.
import type { DocumentNode, Node } from './ast.ts'
import { hasNoSpelling, parseChunk } from './write-check.ts'
import { onlyUnspelledLost } from './write-group-shape.ts'
import { restoreEarlyState, saveEarlyState, writeGroup } from './write-plan-group.ts'
import { withinRepairBudget } from './write-repair-state.ts'
import type { Writer } from './write-state.ts'
import { ATTR_EQUALS, BRACKET_CLOSE, BRACKET_OPEN, OPEN_BRACE } from './write-tables.ts'
import type { WriterRun } from './write.ts'

/** The second and third write, and as much again since either can take more rounds than the first. */
const WRITES_AHEAD = 4

/**
 * C2-I-033: brackets in a quoted attribute value are opaque, so an escape among them becomes part of the value. The
 * group is first written with every bracket counted, which holds whatever happens to the attribute. Where that loses
 * something, it is written again with those brackets left bare (C2-W-010).
 */
export function writeShieldedGroup(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean): number {
  const saved = saveEarlyState(w)
  const before = saved.losses.entries
  const spent = w.work.spent
  const end = writeGroup(w, run, document, from, first)
  const lost = w.losses.entries.length - before
  if (lost === 0 || !holdsShield(w) || refused(w)) return end
  // C2-W-133: two more writes have to fit, or a refusal would replace the result already here.
  if (!withinRepairBudget(w, w.work.chars - WRITES_AHEAD * (w.work.spent - spent))) return end
  const group = document.children.slice(from, end)
  if (keepsContent(w, group, first, before)) return end
  w.attributeShields = true
  try {
    restoreEarlyState(w, saved)
    writeGroup(w, run, document, from, first)
  } finally {
    w.attributeShields = false
  }
  if (!refused(w) && (w.losses.entries.length - before < lost || keepsContent(w, group, first, before))) return end
  // The losses are kept as a mark, not a copy, so the first result is written again.
  restoreEarlyState(w, saved)
  return writeGroup(w, run, document, from, first)
}

function refused(w: Pick<Writer, 'losses'>): boolean {
  return w.losses.entries.at(-1)?.code === 'writer-refused'
}

/** C2-A-175: a node without a spelling is lost in every form, so the content it held decides. */
function keepsContent(w: Writer, group: readonly Node[], first: boolean, before: number): boolean {
  if (!w.losses.nodes.slice(before).every(node => node !== null && hasNoSpelling(w, node))) return false
  const lead = first && !w.blankFirst
  return onlyUnspelledLost(w, group, lead, before, parseChunk(w, `${lead ? '' : '\n'}${w.lines.join('\n')}\n`))
}

/** The second write differs only for a bracket beside an attribute, or in the content a lost wrapper leaves. */
function holdsShield(w: Pick<Writer, 'lines' | 'lostContent'>): boolean {
  const source = w.lines.join('\n')
  if (!source.includes(BRACKET_OPEN) && !source.includes(BRACKET_CLOSE)) return false
  return w.lostContent.size > 0 || (source.includes(OPEN_BRACE) && source.includes(ATTR_EQUALS))
}
