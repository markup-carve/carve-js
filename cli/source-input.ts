// Source bytes and includes shared by the CLI's file commands.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { includeDependencies, type DocumentNode } from '../src/index.ts'
import { type IncludeAnswer, type IncludeConfig, type IncludeRequest } from '../src/include-settings.ts'
import { CliError } from './errors.ts'
import { type ParsedArgs, reportPaths } from './flags.ts'
import { importText } from '../import/src/kit.ts'
import { cliIncludes } from './include-fs.ts'
import { reportReplaces } from './same-file.ts'

/** C2-T-013: a file by its path as given, standard input as `<stdin>`. */
export function nameOf(path: string): string {
  return path === '-' ? '<stdin>' : path
}

export function readBytes(path: string): Buffer {
  try { return path === '-' ? readFileSync(0) : readFileSync(path) }
  catch (error) { throw new CliError('input-unreadable', `${nameOf(path)}: ${String(error)}`) }
}

/** C2-T-012: Carve source is never refused for its encoding; a tree in JSON is strict UTF-8. */
export function strictText(path: string, bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) }
  catch { throw new CliError('input-unreadable', `${nameOf(path)}: a tree in JSON is not UTF-8`) }
}

export function lenientText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
}

/** C2-T-078: malformed BBCode bytes are refused; the other formats decode as Carve source does. */
export function importSource(bytes: Uint8Array, isBbcode: boolean): string {
  return isBbcode ? importText(bytes, 'bbcode') : lenientText(bytes)
}

/** The texts of the included files the run read, by id, so that an entry of one counts its line there (C2-T-019). */
export const includedTexts = new Map<string, string>()

/** The paths of the included files the current input read. */
export const includedPaths = new Set<string>()

/** C2-T-015: once the includes of an input are resolved, and before its product: no report replaces a file they read. */
export function checkIncludedReports(args: ParsedArgs): void {
  const paths = [...includedPaths]
  includedPaths.clear()
  for (const report of paths.length === 0 ? [] : reportPaths(args.values)) {
    const included = paths.find((path) => reportReplaces(report, path, 'input'))
    if (included !== undefined) throw new CliError('usage', `the report ${report} cannot replace the included file ${included}`)
  }
}

/** C2-T-018: the includes of an entry, unless `--no-includes` turns expansion off. */
export function includesOf(path: string, args: ParsedArgs): { includes?: IncludeConfig } {
  if (args.values['includes'] === false) return {}
  const root = args.values['include-root']
  let config: ReturnType<typeof cliIncludes>
  try { config = cliIncludes(path, typeof root === 'string' ? root : undefined) }
  catch (error) { throw new CliError('usage', `the include root cannot be read: ${String(error)}`) }
  if (config === null) return {}
  const { resolver, directory } = config
  const recorded = (request: IncludeRequest): IncludeAnswer => {
    const answer = resolver(request)
    if ('text' in answer) {
      includedTexts.set(answer.id, typeof answer.text === 'string' ? answer.text : lenientText(answer.text))
      includedPaths.add(join(directory, answer.id))
    }
    return answer
  }
  return { includes: { ...(config.file === undefined ? {} : { file: config.file }), resolver: recorded } }
}

export function includeEntry(display: string, document: DocumentNode): object {
  return { file: display, dependencies: includeDependencies(document) }
}
