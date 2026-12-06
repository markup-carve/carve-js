import { DirectoryImportError, importMarkdownDirectory, type DirectoryFormat } from './directory-import.ts'
import { CliError } from './errors.ts'
import { type ParsedArgs } from './flags.ts'

/** Run the reference engine's Markdown directory import. */
export function importDirectory(args: ParsedArgs): number {
  let summary: ReturnType<typeof importMarkdownDirectory>
  try { summary = importMarkdownDirectory(args.values['directory'] as string, args.values['output'] as string, args.values['from'] as DirectoryFormat) }
  catch (error) {
    if (error instanceof DirectoryImportError) throw new CliError(error.unreadable ? 'input-unreadable' : 'usage', error.message)
    throw error
  }
  process.stdout.write(`${summary.files} file(s) converted; ${summary.assets} asset(s) copied; ${summary.review} file(s) need review; ${summary.skipped} entry(s) skipped. Report: ${summary.report}\n`)
  return args.values['strict-losses'] === true && (summary.review > 0 || summary.skipped > 0) ? 1 : 0
}
