// The fallback rounds of a group whose carets are escaped because a pending text note lost a node.
import type { Node, TextNode } from './ast.ts'
import { protectedPartners } from './write-bracket-run.ts'
import { repairLoneClosers } from './write-check-stageb.ts'
import { createCheck } from './write-check-state.ts'
import { earlyTextNoteClosers, type Check } from './write-check.ts'
import { escapePartnerClosers } from './write-kinds.ts'
import { addEscapes } from './write-layout-sidecar.ts'
import { collapsedReferenceTexts } from './write-lint.ts'
import { dropEscapes, restoreGroup, saveGroup } from './write-repair-group.ts'
import type { Writer } from './write-state.ts'
import { BRACKET_OPEN, NOTE_PREFIX } from './write-tables.ts'

// A newly reported opener can leave its partner free to end an enclosing label.
export function repairFallbackPartners(w: Writer, group: readonly Node[], reported: readonly [TextNode, number][]): void {
  if (!reported.some(([text, at]) => text.value[at] === BRACKET_OPEN)) return
  if (w.attributeShields) repairShieldedPartners(w, group)
  // An escaped opener leaves its closer to a pending text note. The first write keeps the escapes of an authored form.
  if (!w.bareCarets) addEscapes(w, earlyTextNoteClosers(group, w, true))
}

function repairShieldedPartners(w: Writer, group: readonly Node[]): void {
  const partners = createCheck(w)
  escapePartnerClosers(partners, group)
  addEscapes(w, partners.escapes)
  if (partners.escapes.length) dropEscapes(w, protectedPartners(group, w.escapes))
  const exposed = createCheck(w)
  repairLoneClosers(exposed, group)
  addEscapes(w, exposed.escapes)
}

/** An escape in the text of a collapsed reference changes its key. A pending note reads the caret of the label bare. */
export function changesLabelKey(w: Pick<Writer, 'noteRounds'>, text: TextNode, at: number): boolean {
  return text.value[at] === BRACKET_OPEN || (w.noteRounds && at === 0 && text.value[at] === NOTE_PREFIX)
}

/** Rounds that can each expose one more opener of the label before the reference. */
const MAX_NOTE_ROUNDS = 4

/**
 * C2-I-089, C2-W-125 case eight: a collapsed caret label forms only while the text note before it stays pending. The
 * openers a failed fallback reports take their escapes beside a bare `^[`, and each frees a closer that needs one too.
 * True where the group is settled or the parse budget is spent.
 */
export function settlePendingNote(w: Writer, group: readonly Node[], failed: Check, trial: () => Check | null): boolean {
  const labels = collapsedReferenceTexts(group)
  if (![...labels].some(text => text.value.startsWith(NOTE_PREFIX))) return false
  const saved = saveGroup(w, 0)
  let check = failed
  for (let round = 0; round < MAX_NOTE_ROUNDS; round++) {
    const asked = check.escapes.filter(([text, at]) => !labels.has(text) && !w.escapes.get(text)?.includes(at) &&
      !(text.value[at] === BRACKET_OPEN && text.value[at - 1] === NOTE_PREFIX))
    if (asked.length === 0) break
    addEscapes(w, asked)
    repairFallbackPartners(w, group, asked)
    const next = trial()
    if (next === null || next.readsBack) return true
    check = next
  }
  restoreGroup(w, saved)
  return false
}
