// Writes a group again in another bracket form where the first one lost something.
import type { DocumentNode, Node } from './ast.ts'
import { caretText } from './write-check-openers.ts'
import { hasNoSpelling, parseChunk } from './write-check.ts'
import { onlyUnspelledLost } from './write-group-shape.ts'
import { restoreEarlyState, saveEarlyState, writeGroup } from './write-plan-group.ts'
import { groupNodes, withinRepairBudget } from './write-repair-state.ts'
import type { Writer } from './write-state.ts'
import { ATTR_EQUALS, BRACKET_CLOSE, BRACKET_OPEN, OPEN_BRACE } from './write-tables.ts'
import type { WriterRun } from './write.ts'

interface Mode extends Pick<Writer, 'attributeShields' | 'bareCarets'> {
  /** Whether the repair rounds write the group, as they do for a document that lost a node (C2-W-088). */
  rounds: boolean
}

/** Writes after the first can take more rounds than it did. */
const COST_AHEAD = 2

/**
 * A bracket inside a quoted attribute value is opaque (C2-I-033), and a pending note lets a label keep its caret bare
 * (C2-I-089). An escape placed later can undo either, so the group is first written with every bracket counted. Where
 * that loses something, it is written again by the repair rounds, then without bare carets, then with the quoted
 * brackets left out (C2-W-010).
 */
export function writeShieldedGroup(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean): number {
  const saved = saveEarlyState(w)
  const before = saved.losses.entries
  const spent = w.work.spent
  const end = writeGroup(w, run, document, from, first)
  let least = w.losses.entries.length - before
  if (least === 0 || refused(w)) return end
  const group = document.children.slice(from, end)
  const modes = otherModes(w, run, group)
  if (modes.length === 0 || keepsContent(w, group, first, before)) return end
  // C2-W-133: every further write has to fit, or a refusal would replace the result already here.
  if (!withinRepairBudget(w, w.work.chars - (modes.length + 1) * COST_AHEAD * (w.work.spent - spent))) return end
  const write = (mode: Mode): void => {
    restoreEarlyState(w, saved)
    w.attributeShields = mode.attributeShields
    w.bareCarets = mode.bareCarets
    writeGroup(w, mode.rounds ? { ...run, path: 'repair' } : run, document, from, first)
    w.attributeShields = FIRST.attributeShields
    w.bareCarets = FIRST.bareCarets
  }
  let best = FIRST
  let last = FIRST
  for (const mode of modes) {
    write(mode)
    last = mode
    if (refused(w)) continue
    const lost = w.losses.entries.length - before
    if (lost === 0 || keepsContent(w, group, first, before)) return end
    if (lost < least) {
      least = lost
      best = mode
    }
  }
  // The losses are kept as a mark, not a copy, so an earlier result is written again.
  if (best !== last) write(best)
  return end
}

const FIRST: Mode = { attributeShields: false, bareCarets: true, rounds: false }

/** The forms that can differ from the first one for the source written last. */
function otherModes(w: Pick<Writer, 'lines' | 'lostContent'>, run: WriterRun, group: readonly Node[]): Mode[] {
  const source = w.lines.join('\n')
  if (!source.includes(BRACKET_OPEN) && !source.includes(BRACKET_CLOSE)) return []
  const modes: Mode[] = []
  if (groupNodes(group).some(node => (node.type === 'link' || node.type === 'span') && caretText(node))) {
    if (run.path === 'plan' && run.check) modes.push({ ...FIRST, rounds: true })
    modes.push({ ...FIRST, bareCarets: false })
  }
  if (w.lostContent.size > 0 || (source.includes(OPEN_BRACE) && source.includes(ATTR_EQUALS))) {
    modes.push({ ...FIRST, attributeShields: true })
  }
  return modes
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
