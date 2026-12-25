// The modes in which a group is written again after it lost something (C2-W-010, C2-W-088).
import type { DocumentNode, Node } from './ast.ts'
import { spellPendingNotes } from './write-group-shape.ts'
import { memoMode, type ModeMemo } from './write-mode-memo.ts'
import { startsWithCaret } from './write-pending-note.ts'
import { restoreEarlyState, saveEarlyState, writeGroup } from './write-plan-group.ts'
import { groupNodes, keepsContent, refused, withinRepairBudget } from './write-repair-state.ts'
import type { Writer } from './write-state.ts'
import type { ModeSwitches } from './write-switches.ts'
import { ATTR_EQUALS, BRACKET_CLOSE, BRACKET_OPEN, NOTE_PREFIX, OPEN_BRACE } from './write-tables.ts'
import { holdsUnreadable } from './write-unreadable.ts'
import type { WriterRun } from './write.ts'

interface Mode extends Pick<ModeSwitches, 'attributeShields' | 'noteShields' | 'bareCarets' | 'noteRounds'> {
  /** Whether every caret pair counts for a pending note, not only one that it lets form. */
  anyCaret: boolean
  /** Whether the repair rounds write the group, as they do for a document that lost a node (C2-W-088). */
  rounds: boolean
}

/** What all retries together may charge: a multiple of the first write, or this many characters for a small group. */
const RETRY_FACTOR = 3
const RETRY_FLOOR = 20_000

export function writeGroupModes(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean): number {
  const saved = saveEarlyState(w)
  const before = saved.losses.entries
  const spent = w.work.spent
  const end = writeGroup(w, run, document, from, first)
  if (w.losses.entries.length === before || refused(w)) return end
  const group = document.children.slice(from, end)
  const modes = otherModes(w, run, group)
  if (modes.length === 0 || keepsContent(w, group, first, before)) return end
  const allowed = Math.max(RETRY_FLOOR, RETRY_FACTOR * (w.work.spent - spent))
  // C2-W-133: the retries and a last write have to fit, or a refusal would replace the result already here.
  if (!withinRepairBudget(w, w.work.chars - 2 * allowed)) return end
  const cap = w.work.spent + allowed
  const memo: ModeMemo = []
  const write = (mode: Mode): void => {
    restoreEarlyState(w, saved)
    const { chars, spent: charged } = w.work
    setMode(w, mode)
    const { caretPairs } = w
    if (mode.anyCaret) {
      w.switches.heldPairs = caretPairs
      w.caretPairs = null
    }
    const own: WriterRun = mode.rounds ? { ...run, path: 'repair' } : run
    memoMode(w, own, memo, () => { writeGroup(w, own, document, from, first) })
    setMode(w, FIRST)
    w.switches.heldPairs = null
    w.caretPairs ??= caretPairs
    // The rounds read some results back without a charge.
    w.work.spent = Math.max(w.work.spent, charged + w.work.chars - chars)
  }
  // No mode can end the loop for a shape that no source gives.
  for (const mode of holdsUnreadable(group) ? [] : modes) {
    w.work.cap = cap
    write(mode)
    w.work.cap = Infinity
    if (!refused(w) && (w.losses.entries.length === before || keepsContent(w, group, first, before))) return end
  }
  // Fewer reported losses can hide one, so only a form that keeps the content replaces the first. The last
  // write counts every caret pair, since no form is known to keep one with fewer escapes.
  write({ ...FIRST, anyCaret: true })
  spellPendingNotes(w, document, group, first && !w.blankFirst, end, saved.losses, true)
  return end
}

function setMode({ switches }: Pick<Writer, 'switches'>, mode: Mode): void {
  switches.attributeShields = mode.attributeShields
  switches.noteShields = mode.noteShields
  switches.bareCarets = mode.bareCarets
  switches.noteRounds = mode.noteRounds
}

const FIRST: Mode = { attributeShields: false, noteShields: true, bareCarets: true, noteRounds: false, anyCaret: false, rounds: false }

/** The forms that can differ from the first one for the source written last. */
function otherModes(w: Pick<Writer, 'lines' | 'lostContent'>, run: WriterRun, group: readonly Node[]): Mode[] {
  const source = w.lines.join('\n')
  if (!source.includes(BRACKET_OPEN) && !source.includes(BRACKET_CLOSE)) return []
  const modes: Mode[] = []
  const nodes = groupNodes(group)
  const texts = nodes.filter(node => node.type === 'text')
  const carets = texts.some(node => node.value.includes(NOTE_PREFIX))
  if (carets) modes.push({ ...FIRST, bareCarets: false })
  if (texts.some(node => w.lostContent.has(node)) || (source.includes(OPEN_BRACE) && source.includes(ATTR_EQUALS))) {
    modes.push({ ...FIRST, attributeShields: true })
    if (carets) modes.push({ ...FIRST, attributeShields: true, bareCarets: false }, { ...FIRST, noteShields: false })
  }
  // Late, since the rounds can take all that the retries may charge.
  if (carets && run.path === 'plan' && run.check) modes.push({ ...FIRST, rounds: true })
  // Last, since these rounds keep escapes that the forms above do without.
  if (carets) modes.push({ ...FIRST, bareCarets: false, noteRounds: true })
  if (!nodes.some(startsWithCaret)) return modes
  return [FIRST, ...modes].map((mode): Mode => ({ ...mode, anyCaret: true })).concat(modes)
}
