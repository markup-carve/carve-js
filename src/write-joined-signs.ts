// C2-W-117: beside a loss that no spelling avoids, the signs that the text before them joins are still written.
import type { DocumentNode, Node } from './ast.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { addEscapes } from './write-layout-sidecar.ts'
import { RecoveryLimit } from './write-readback.ts'
import { compareGroup, restoreGroup, saveGroup } from './write-repair-group.ts'
import { addRequested, reportStageBLosses } from './write-repair-stageb.ts'
import { groupNodes, resetLines, withinRepairBudget } from './write-repair-state.ts'
import { signHeadRepairs } from './write-sign-runs.ts'
import { keepLosses, type LossMark, rollBackLosses, type Writer } from './write-state.ts'

/** The backslashes of the signs, and the round for the text run that the first of them leaves on its own. */
const MAX_ROUNDS = 4

/**
 * The group did not read back and keeps a loss. Where a text joins a sign of the tree (C2-W-090), the form with that
 * sign escaped replaces it if it reports fewer losses. It is optional, so a spent budget (C2-W-133) refuses nothing.
 */
export function spellJoinedSigns(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, end: number,
  mark: LossMark): void {
  const lost = w.losses.nodes.slice(mark.entries)
  if (!lost.some((node) => node?.type === 'smart_punctuation')) return
  if (w.losses.entries.slice(mark.entries).some((entry) => entry.code === 'writer-refused')) return
  const heads = signHeadRepairs(w.work, groupNodes(group)).filter(([text, at]) => w.escapes.get(text)?.includes(at) !== true)
  if (heads.length === 0) return
  const start = w.work.chars
  const saved = saveGroup(w, end)
  const putBack = keepLosses(w, mark)
  try {
    addEscapes(w, heads)
    if (escapedForm(w, document, group, first, mark, start) && w.losses.nodes.length < mark.entries + lost.length) return
  } catch (error) {
    if (!(error instanceof RecoveryLimit)) throw error
  } finally {
    w.work.spent += w.work.chars - start
  }
  rollBackLosses(w, mark)
  putBack()
  restoreGroup(w, saved)
}

/** Writes the group and reports its losses; false where the budget is spent. */
function escapedForm(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, mark: LossMark,
  start: number): boolean {
  for (let round = 1; ; round++) {
    rollBackLosses(w, mark)
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (!withinRepairBudget(w, start)) return false
    const check = compareGroup(w, document, group, first, true, undefined, true)
    if (check.readsBack) return true
    if (round < MAX_ROUNDS && addRequested(w, group, check)) continue
    reportStageBLosses(w, group, check, check, mark.entries)
    return true
  }
}
