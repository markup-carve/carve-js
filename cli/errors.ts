import cli from '../data/cli.json' with { type: 'json' }
import { CarveInputError, CarveLayoutError, CarveOptionError, CarveRenderError, CarveTreeError,
  CarveWriteError } from '../src/index.ts'
import { CarvePatchError } from '../src/tree-patch.ts'
import { CarveMergeError } from '../src/tree-merge.ts'
import { CarveSourcePatchError } from '../src/source-patch.ts'
import { ImportInputError, ImportLimitError } from '../import/src/index.ts'
import { UsageError } from './flags.ts'

const STATUS: ReadonlyMap<string, number> = new Map(cli.categories.map((row) => [row.name, row.status]))

/** A failure of the program with its C2-T-040 category. */
export class CliError extends Error {
  readonly category: string
  constructor(category: string, message: string) {
    super(message)
    this.category = category
  }
}

export interface CliFailure { category: string, status: number }

function categoryOf(error: unknown): string {
  if (error instanceof CliError) return error.category
  if (error instanceof UsageError || error instanceof CarveOptionError) return 'usage'
  if (error instanceof CarveInputError) return 'input-invalid'
  if (error instanceof CarveTreeError || error instanceof CarveLayoutError || error instanceof CarvePatchError ||
    error instanceof CarveMergeError || error instanceof CarveSourcePatchError) return 'ast-json-invalid'
  if (error instanceof ImportInputError || error instanceof ImportLimitError) return 'import-input-invalid'
  if (error instanceof CarveWriteError) return 'writer-refused'
  return error instanceof CarveRenderError ? 'render-loss' : 'usage'
}

/** C2-W-101 and C2-T-006: map public errors to command status and category. */
export function classifyCliError(error: unknown): CliFailure {
  const category = categoryOf(error)
  return { category, status: STATUS.get(category) ?? 2 }
}
