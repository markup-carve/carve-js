// Source bytes, includes and raw HTML checks shared by the CLI's file commands.
import { readFileSync } from 'node:fs'
import { includeDependencies, parse, type DocumentNode } from '../src/index.ts'
import { forEachSlot, type Node } from '../src/ast.ts'
import { type IncludeAnswer, type IncludeConfig, type IncludeRequest } from '../src/include-settings.ts'
import { CliError } from './errors.ts'
import { type ParsedArgs } from './flags.ts'
import { importText } from '../import/src/kit.ts'
import { cliIncludes } from './include-fs.ts'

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
export function importSource(bytes: Uint8Array, from: unknown): string {
  return from === 'bbcode' ? importText(bytes, from) : lenientText(bytes)
}

/** The texts of the included files the run read, by id, so that an entry of one counts its line there (C2-T-019). */
export const includedTexts = new Map<string, string>()

/** C2-T-018: the includes of an entry, unless `--no-includes` turns expansion off. */
export function includesOf(path: string, args: ParsedArgs): { includes?: IncludeConfig } {
  if (args.values['includes'] === false) return {}
  const root = args.values['include-root']
  let config: ReturnType<typeof cliIncludes>
  try { config = cliIncludes(path, typeof root === 'string' ? root : undefined) }
  catch (error) { throw new CliError('usage', `the include root cannot be read: ${String(error)}`) }
  if (config === null) return {}
  const resolver = config.resolver
  const recorded = (request: IncludeRequest): IncludeAnswer => {
    const answer = resolver(request)
    if ('text' in answer) includedTexts.set(answer.id, typeof answer.text === 'string' ? answer.text : lenientText(answer.text))
    return answer
  }
  return { includes: { ...config, resolver: recorded } }
}

function hasRawHtml(document: DocumentNode): boolean {
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'raw_block' || node.type === 'raw_inline') && node.format === 'html') return true
    forEachSlot(node, (nodes) => { for (const child of nodes) pending.push(child) })
  }
  return false
}

const RAW_HTML_FORMAT = Buffer.from('=html')

// A raw format is the name right behind `=` (C2-I-021, C2-B-116), so bytes without `=html` hold no raw HTML.
export function holdsRawHtml(input: DocumentNode | Uint8Array): boolean {
  if (!(input instanceof Uint8Array)) return hasRawHtml(input)
  return Buffer.from(input.buffer, input.byteOffset, input.byteLength).includes(RAW_HTML_FORMAT) && hasRawHtml(parse(input))
}

export function includeEntry(display: string, document: DocumentNode): object {
  return { file: display, dependencies: includeDependencies(document) }
}
