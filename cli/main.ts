#!/usr/bin/env node
import { gitDriver } from './git-driver.ts'
import { parseArgs, help } from './flags.ts'
import { classifyCliError, INTERNAL_STATUS, run } from './run.ts'
import { CarveWriteError } from '../src/index.ts'
import { writerHasLoss } from '../src/write.ts'
import { CARVE_VERSION } from './version.ts'

function errorMessage(error: unknown): string {
  if (!(error instanceof CarveWriteError)) return error instanceof Error ? error.message : String(error)
  const losses = error.diagnostics.filter((entry) => writerHasLoss([entry]))
    .map((entry) => `${entry.code} at ${entry.path || '/'}`).join(', ')
  return `${error.message}: ${losses}`
}

function main(): number {
  try {
    // Git supplies opaque operands, including file names that look like flags.
    if (process.argv[2] === 'git') return gitDriver(process.argv.slice(3))
    const args = parseArgs(process.argv.slice(2))
    if (args.help) { process.stdout.write(help(args.command)); return 0 }
    // C2-T-081: the name of the engine, a space and its version.
    if (args.version) { process.stdout.write(`carve-js ${CARVE_VERSION}\n`); return 0 }
    return run(args)
  } catch (error) {
    const failure = classifyCliError(error)
    if (failure !== null) {
      process.stderr.write(`carve[${failure.category}]: ${errorMessage(error)}\n`)
      return failure.status
    }
    // C2-T-039 reserves the bracket prefix for the categories of C2-T-040; a defect of the program has none.
    const detail = error instanceof Error ? error.stack ?? error.message : String(error)
    process.stderr.write(`carve: internal error: ${detail}\n`)
    return INTERNAL_STATUS
  }
}

// Node reports a failed write after `main` has returned.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  // A reader that closed its pipe, such as `head`, has what it wants.
  if (error.code === 'EPIPE') return
  process.stderr.write('carve[output-unwritable]: standard output: cannot be written\n')
  process.exitCode = 2
})
process.exitCode = main()
