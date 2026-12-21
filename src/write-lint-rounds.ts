import type { Node, TextNode } from './ast.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { addAsked } from './write-layout-sidecar.ts'
import { askForText, lintCandidates, addMissingCaretEscapes } from './write-lint.ts'
import { pairEscapes, type Asked } from './write-pairs.ts'
import { readsBack, roundSources } from './write-plan-readback.ts'
import { parseChunk } from './write-readback.ts'
import { MAX_PAIR_ROUNDS, restoreGroup, saveGroup, type SavedGroup } from './write-repair-group.ts'
import { refuseRepair, resetLines, withinRepairBudget } from './write-repair-state.ts'
import type { Writer } from './write-state.ts'

/** C2-W-146 keeps a round of lint escapes only when the group still reads back. */
export function finishWriterLint(w: Writer, group: readonly Node[], first: boolean, end: number, start?: number): void {
  const checks = lintCandidates(w.lines.join('\n'), group, w.escapes)
  if (!(checks.pairs || checks.caret || checks.text)) return
  const fits = () => start === undefined || withinRepairBudget(w, start)
  const refuse = () => { if (group[0] !== undefined) refuseRepair(w, group[0]) }
  if (!fits()) return refuse()
  const expected = start !== undefined ? parseChunk(w, `${first ? '' : '\n'}${w.lines.join('\n')}\n`).children : group
  runLintRounds(w, group, first, end, { checks, fits, refuse, expected })
}

interface LintPass {
  checks: ReturnType<typeof lintCandidates>
  expected: readonly Node[]
  fits: () => boolean
  refuse: () => void
}

function runLintRounds(w: Writer, group: readonly Node[], first: boolean, end: number, pass: LintPass): void {
  const { fits, refuse, expected, checks } = pass
  let upper = Infinity
  for (let round = 0; round < MAX_PAIR_ROUNDS; round++) {
    const request = lintRound(w, group, first, checks, round, Math.max(1, Math.floor(upper / 2)), fits)
    if (request === undefined) return refuse()
    if (request === null) return
    const { asked, depth, dependent } = request
    const saved = saveGroup(w, end)
    const tryBatch = (batch: Asked) => tryLintRound(saved, w, group, first, batch, expected, fits)
    const result = tryBatch(asked) && (dependent === null || tryBatch(dependent))
    if (result === undefined) {
      restoreGroup(w, saved)
      return refuse()
    }
    if (result) {
      upper = upper > depth ? upper - depth : Infinity
      continue
    }
    restoreGroup(w, saved)
    // A failed batch need not invalidate its first round. Retry shorter
    // prefixes until the committed part is known or the first round fails.
    if (depth === 1) return
    upper = depth
  }
}

function lintRound(w: Writer, group: readonly Node[], first: boolean, checks: ReturnType<typeof lintCandidates>,
  round: number, limit: number, fits: () => boolean) {
  const { pairs, caret, text, exposed } = checks
  const asked = pairs ? pairEscapes(group, w.escapes) : new Map<TextNode, number[]>()
  if (caret) addMissingCaretEscapes(w, group, asked)
  // Most ordinary pairs settle in one round. Batch the remaining requests
  // when they share a closer, even if the spelling has no text warning.
  const schedule = text || checks.continued || (round > 0 && (exposed || (pairs && asked.size > 0)))
  const batch = schedule ? askForWrittenText(w, group, first, asked, limit, fits) : { asked, depth: 1, dependent: null }
  if (batch === undefined) return undefined
  return asked.size === 0 ? null : batch
}

function tryLintRound(saved: SavedGroup, w: Writer, group: readonly Node[], first: boolean,
  asked: Asked, expected: readonly Node[], fits: () => boolean): boolean | undefined {
  addAsked(w, asked)
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (saved.lines.length === w.lines.length && saved.lines.every((line, i) => line === w.lines[i])) return false
  if (!fits()) return undefined
  return readsBack(w, expected, first)
}

function askForWrittenText(w: Writer, group: readonly Node[], first: boolean, asked: Asked, limit: number, fits: () => boolean) {
  const source = `${first ? '' : '\n'}${w.lines.join('\n')}\n`
  const reuse = w.parsed !== null && roundSources.get(w.parsed) === source
  if (!reuse && !fits()) return undefined
  const tree = reuse ? w.parsed! : parseChunk(w, source)
  return askForText(w, source, tree, group, asked, limit)
}
