// C2-T-005: a call reads the options of data/options.json whose `read_by` names a stage the call runs, and refuses
// the others (C2-H-137). The stages of each call follow its row of the C2-T-005 table.
import { OPTION_STAGES, type OptionStage } from './option-tables.ts'

interface CallStages {
  readonly stages: readonly OptionStage[]
  /** Options of data/options.json the call's row names although no stage of the call reads them as a whole. */
  readonly also?: readonly string[]
}

const PARSE: CallStages = { stages: ['parse', 'resolve', 'tree'] }
const RENDER: CallStages = { stages: ['parse', 'resolve', 'render', 'tree'] }
const TREE: CallStages = { stages: ['tree'] }

export const CALL_STAGES = {
  parse: PARSE,
  render: RENDER,
  /** Two trees and the render options: no parse stage, so `includes` is refused. */
  renderDiff: { stages: ['resolve', 'render', 'tree'] },
  format: { stages: ['format'] },
  /** A tree, its sidecar, `alignTables` and `extensions`: the writer does not normalize. */
  write: { stages: ['tree'], also: ['alignTables'] },
  /** The `carve` target of `writeDocument` and a writer registry; every writer reads `strictLosses`. */
  writeDocument: { stages: ['tree'], also: ['alignTables', 'strictLosses'] },
  lint: { stages: ['lint', 'parse'] },
  importDocument: { stages: ['import'] },
  tree: TREE,
} as const satisfies Readonly<Record<string, CallStages>>

export type Call = keyof typeof CALL_STAGES

/** True when `call` reads the option `name` of data/options.json. */
export function callReads(call: Call, name: string): boolean {
  const entry: CallStages = CALL_STAGES[call]
  if (entry.also?.includes(name) === true) return true
  return OPTION_STAGES.get(name)?.some((stage) => entry.stages.includes(stage)) === true
}

/** The options of data/options.json that `call` reads. */
export function optionsReadBy(call: Call): string[] {
  return [...OPTION_STAGES.keys()].filter((name) => callReads(call, name))
}
