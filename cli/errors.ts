import cli from '../data/cli.json' with { type: 'json' }
import { CarveInputError, CarveLayoutError, CarveOptionError, CarveRenderError, CarveTreeError,
  CarveWriteError } from '../src/index.ts'
import { CarvePatchError } from '../src/tree-patch.ts'
import { CarveMergeError } from '../src/tree-merge.ts'
import { CarveSourcePatchError } from '../src/source-patch.ts'
import { CarveReversiblePatchError } from '../src/reversible-tree-patch.ts'
import { CarvePreservationError } from '../src/table-preservation.ts'
import { ImportInputError, ImportLimitError } from '../import/src/index.ts'
import { UsageError } from './flags.ts'

/** The failure categories of C2-T-040, the rows of `categories` in data/cli.json. */
export type CliCategory = 'render-loss' | 'writer-refused' | 'merge-conflict' | 'import-tree-invalid' | 'include-unresolved' |
  'flatten-changed' | 'usage' | 'input-unreadable' | 'input-invalid' | 'ast-json-invalid' | 'import-input-invalid' |
  'output-unwritable'

const STATUS: ReadonlyMap<string, number> = new Map(cli.categories.map((row) => [row.name, row.status]))

/** The status of a failure no category covers: a defect of the program, not of its input (EX_SOFTWARE). */
export const INTERNAL_STATUS = 70

/** A failure of the program with its C2-T-040 category. */
export class CliError extends Error {
  readonly category: CliCategory
  constructor(category: CliCategory, message: string) {
    super(message)
    this.category = category
  }
}

export interface CliFailure { category: CliCategory, status: number }

type ErrorClass = abstract new (...args: never[]) => Error

/** C2-T-040: the library errors of each category. */
const CATEGORIES: readonly (readonly [CliCategory, readonly ErrorClass[]])[] = [
  ['usage', [UsageError, CarveOptionError]],
  ['input-invalid', [CarveInputError]],
  ['ast-json-invalid', [CarveTreeError, CarveLayoutError, CarvePatchError, CarveMergeError, CarveSourcePatchError,
    CarveReversiblePatchError]],
  ['import-input-invalid', [ImportInputError, ImportLimitError]],
  ['writer-refused', [CarveWriteError]],
  ['render-loss', [CarveRenderError, CarvePreservationError]],
]

/** The category of a failure; an error the table does not name has none. */
function categoryOf(error: unknown): CliCategory | undefined {
  if (error instanceof CliError) return error.category
  return CATEGORIES.find(([, types]) => types.some((type) => error instanceof type))?.[0]
}

/** C2-W-101 and C2-T-040: the category and status of a failure, or `null` for an internal failure. */
export function classifyCliError(error: unknown): CliFailure | null {
  const category = categoryOf(error)
  return category === undefined ? null : { category, status: STATUS.get(category) ?? 2 }
}
