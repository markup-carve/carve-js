// The switches in which the writes of one group differ (write-modes.ts), and which of them a write read with an effect.
import type { CaretPairMemo } from './write-caret-memo.ts'

/** What `ModeSwitches.effects` holds of each switch. */
export const ATTRIBUTE_SHIELDS = 1
export const NOTE_SHIELDS = 2
export const BARE_CARETS = 4
export const NOTE_ROUNDS = 8
export const ANY_CARET = 16

/** The copies of a writer that the probes make share this object with it. */
export class ModeSwitches {
  /** C2-I-033: whether the bracket repairs skip a quoted attribute value, as only the second write of a group does. */
  attributeShields = false
  /** The same for the scan that finds the note a label may keep its caret bare in. */
  noteShields = true
  /** C2-I-089: whether a pending text note may leave a caret or its own bracket bare; false where that lost a node. */
  bareCarets = true
  /** C2-I-089: whether a failed fallback goes on beside a bare `^[`, after every other form lost a node. */
  noteRounds = false
  /** The memo of the caret pairs while `anyCaret` keeps it from the writer. */
  heldPairs: CaretPairMemo | null = null
  /** Whether the reads that decide something are noted: a place that reads a switch then tests its other value too. */
  tracked = false
  /** The switches whose other value would have changed something since the group was started. */
  effects = 0

  get anyCaret(): boolean {
    return this.heldPairs !== null
  }

  /** Notes that the other value of `mode` would change what the writer does. */
  note(mode: number): void {
    this.effects |= mode
  }

  /** Whether a read of `mode` still has to be tested for an effect. */
  tests(mode: number): boolean {
    return this.tracked && (this.effects & mode) === 0
  }

  values(): number {
    return (this.attributeShields ? ATTRIBUTE_SHIELDS : 0) | (this.noteShields ? NOTE_SHIELDS : 0) |
      (this.bareCarets ? BARE_CARETS : 0) | (this.noteRounds ? NOTE_ROUNDS : 0) | (this.anyCaret ? ANY_CARET : 0)
  }
}
