// The modes in which a group is written again after it lost something (C2-W-010, C2-W-088).
import type { Node } from './ast.ts'
import { startsWithCaret } from './write-pending-note.ts'
import type { Writer } from './write-state.ts'
import type { ModeSwitches } from './write-switches.ts'
import { ATTR_EQUALS, BRACKET_CLOSE, BRACKET_OPEN, NOTE_PREFIX, OPEN_BRACE } from './write-tables.ts'
import { holdsUnreadable } from './write-unreadable.ts'
import type { WriterRun } from './write.ts'

export interface Mode extends Pick<ModeSwitches, 'attributeShields' | 'noteShields' | 'bareCarets' | 'noteRounds'> {
  /** Whether every caret pair counts for a pending note, not only one that it lets form. */
  anyCaret: boolean
  /** Whether the repair rounds write the group, as they do for a document that lost a node (C2-W-088). */
  rounds: boolean
}

export function setMode({ switches }: Pick<Writer, 'switches'>, mode: Mode): void {
  switches.attributeShields = mode.attributeShields
  switches.noteShields = mode.noteShields
  switches.bareCarets = mode.bareCarets
  switches.noteRounds = mode.noteRounds
}

export const FIRST: Mode = {
  attributeShields: false, noteShields: true, bareCarets: true, noteRounds: false, anyCaret: false, rounds: false,
}

/**
 * The forms to try after the first one lost something. None can settle a group that holds a shape no source gives, unless
 * the group is read without a lost node or a CR (`keepsContent`): that can take the shape away.
 */
export function formsToTry(modes: readonly Mode[], group: readonly Node[], nodes: readonly Node[]): readonly Mode[] {
  const reduced = nodes.some((node) => node.type === 'ruby' || node.type === 'small_caps' ||
    (node.type === 'text' && node.value.includes('\r')))
  return !reduced && holdsUnreadable(group) ? [] : modes
}

/** The forms that can differ from the first one for the source written last. */
export function otherModes(w: Pick<Writer, 'lines' | 'lostContent'>, run: WriterRun, nodes: readonly Node[]): Mode[] {
  const source = w.lines.join('\n')
  if (!source.includes(BRACKET_OPEN) && !source.includes(BRACKET_CLOSE)) return []
  const modes: Mode[] = []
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
