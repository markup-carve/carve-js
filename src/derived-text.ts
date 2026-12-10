// C2-H-201: the budget for derived text, `derived_text_bytes` and `derived_text_factor` of data/limits.json.
import { type DocumentNode, type Node } from './ast.ts'
import { type Render } from './html-attributes.ts'
import { addFinding, type Findings } from './diagnostics.ts'
import { SNIPPET_BUDGETS } from './snippet-marks.ts'
import { utf8Length } from './positions.ts'
import { JSON_SOURCE_LENGTH } from './ast-json.ts'
import { testDerivedTextBytes } from './harness-limits.ts'

export const DERIVED_TEXT_BYTES = 1_000_000
export const DERIVED_TEXT_FACTOR = 8

/** The budget of one render; a supplied tree without `srcByteLength` has the fixed one. */
export function derivedTextBudget(document: DocumentNode, source: string | number | undefined): number {
  const supplied = document.srcByteLength ?? 0
  const jsonLength = (document as DocumentNode & { [JSON_SOURCE_LENGTH]?: number })[JSON_SOURCE_LENGTH]
  const bounded = jsonLength === undefined ? supplied : Math.min(supplied, jsonLength)
  const bytes = typeof source === 'string' ? utf8Length(source) : source ?? bounded
  return derivedTextLimit(bytes)
}

/** The budget for a source of `bytes` UTF-8 bytes. */
export function derivedTextLimit(bytes: number): number {
  return testDerivedTextBytes() ?? Math.max(DERIVED_TEXT_BYTES, DERIVED_TEXT_FACTOR * bytes)
}

/** What one render has left of its budget; `budget` is -1 until the first draw computes it. */
export interface DerivedBudget {
  budget: number
  left: number
  reported: boolean
  /** The cross-references the profile pass charged, with whether each fit; the render reuses these and charges no more. */
  decided?: Map<Node, boolean>
}

/** The budget a render starts from: what the snippet copies left (C2-N-094), or the whole budget. */
export function startDerivedBudget(document: DocumentNode): DerivedBudget {
  const snippets = SNIPPET_BUDGETS.get(document)
  if (snippets === undefined) return { budget: -1, left: 0, reported: false }
  return { budget: snippets.budget, left: snippets.left, reported: snippets.reported }
}

/**
 * Draws `cost` bytes on `state` and returns true, or returns false where they do not fit what remains; the first node
 * that does not fit is reported in `losses`, once per render.
 */
export function chargeDerived(
  state: DerivedBudget, losses: Findings, node: Node, cost: number, document: DocumentNode, source: string | number | undefined,
): boolean {
  if (state.budget < 0) {
    state.budget = derivedTextBudget(document, source)
    state.left = state.budget
  }
  if (cost <= state.left) {
    state.left -= cost
    return true
  }
  if (!state.reported) {
    state.reported = true
    addFinding(losses, node, { code: 'derived-text-budget', severity: 'warning', channel: 'render-loss', message:
      `Wrote an abbreviation or a cross-reference in its plain form: the derived text of this render reached its budget of ${
        state.budget} bytes` })
  }
  return false
}

/** Draws `text`, escaped for HTML, on the budget of the render (C2-H-201), unless the profile pass already did. */
export function drawDerivedText(r: Render, node: Node, text: string, knownCost?: number): boolean {
  return r.derived.decided?.get(node) ?? chargeDerived(r.derived, r.losses, node, knownCost ?? utf8Length(text), r.document, r.source)
}
