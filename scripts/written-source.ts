// How a written source compares with the `carve` a case states (C2-W-166; conformance/README.md, "Backslashes of a
// repair"): byte for byte, except that text that needs a repair may take other backslashes.
import { type FormatOptions, formatWithDiagnostics, parse, treesEqual } from '../src/index.ts'
import { writerHasLoss } from '../src/write.ts'

// A comment line, a link destination, a quoted attribute value, a code span or a backtick run that nothing closes, or an escape.
const TOKEN = /^[ \t>]*%%[^\n]*|\]\((?:\\.|[^\\)\n])*\)|="(?:\\.|[^\\"\n])*"|(`+)(?!`)(?:[\s\S]*?[^`]\1(?!`))?|\\([!-/:-@[-`{-~])/gm

// C2-B-034 and C2-B-036, after indentation and quote marks.
const ITEM = /^[ \t>]*(?:[-*.]|(?:\d{1,9}|[A-Za-z]|[ivxlcdm]{2,9}|[IVXLCDM]{2,9})[.)])(?:[ \t]|$)/

function withoutBackslashes(source: string): string {
  return source.replace(/\\(?=[!-/:-@[-`{-~])/g, '')
}

/** One part without the escapes of its text. A literal backslash, written as two, stays. */
function bareText(text: string): string {
  return text.replace(TOKEN, (all: string, _run?: string, mark?: string) => mark === undefined || mark === '\\' ? all : mark)
}

/** The lines of a source in parts: runs of blank lines, also in a quote, and the lines between them split before each list item. */
function partsOf(source: string): string[] {
  const out: string[][] = []
  let blank: boolean | undefined
  for (const line of source.split('\n')) {
    const isBlank = /^[ \t>]*$/.test(line)
    if (isBlank !== blank || ITEM.test(line)) out.push([])
    out.at(-1)!.push(line)
    blank = isBlank
  }
  return out.map((lines) => lines.join('\n'))
}

/** The expected source with each part bare in which `written` differs, one at a time, and with all of them bare. */
function bareSources(expected: string, written: string): Set<string> {
  const wanted = partsOf(expected)
  const lines = written.split('\n')
  const differs = wanted.map((text) => lines.splice(0, text.split('\n').length).join('\n') !== text)
  const bareIn = (picked: (index: number) => boolean) => wanted.map((text, index) => picked(index) ? bareText(text) : text).join('\n')
  return new Set([...differs.flatMap((differing, at) => differing ? [bareIn((index) => index === at)] : []), bareIn(() => true)])
}

const WRITER_LOSSES: ReadonlySet<string> = new Set(['field-unspellable', 'structure-unspellable', 'writer-refused'])

/** Whether a `fmt` or a `write` reports the code for a loss (C2-W-134); a parse warning is none. */
export const isWriterLoss = (code: string): boolean => WRITER_LOSSES.has(code)

/** Whether `reported` holds one entry for each of `stated` and no other. */
export function reportsExactly<Entry, Stated>(
  reported: readonly Entry[], stated: readonly Stated[], matches: (entry: Entry, wanted: Stated) => boolean,
): boolean {
  const owner = new Map<number, Stated>()
  // A later stated entry may move an earlier one to another report that also fits it.
  const assign = (wanted: Stated, tried: Set<number>): boolean => reported.some((entry, at) => {
    if (tried.has(at) || !matches(entry, wanted)) return false
    tried.add(at)
    if (owner.has(at) && !assign(owner.get(at)!, tried)) return false
    owner.set(at, wanted)
    return true
  })
  return reported.length === stated.length && stated.every((wanted) => assign(wanted, new Set()))
}

/** The calls `sourceConforms` asks; a test replaces them by an engine that writes other backslashes. */
export interface Engine {
  /** Whether `fmt` returns the source unchanged and reports no loss. */
  stable: (source: string) => boolean
  sameTree: (a: string, b: string) => boolean
}

function engineOf(options: FormatOptions): Engine {
  const { alignTables, extensions, normalize } = options
  const reads = extensions === undefined ? {} : { extensions }
  const writes = { ...reads, ...(alignTables === undefined ? {} : { alignTables }), ...(normalize === undefined ? {} : { normalize }) }
  return {
    stable: (source) => {
      const { source: again, diagnostics } = formatWithDiagnostics(source, writes)
      return again === source && !writerHasLoss(diagnostics)
    },
    sameTree: (a, b) => treesEqual(parse(a, reads), parse(b, reads)),
  }
}

/**
 * Whether `written` stands for the `expected` source of a case. `sameLosses` says that the call reported exactly the
 * losses the case states; without that only the same bytes conform.
 */
export function sourceConforms(
  expected: string, written: string, sameLosses: () => boolean, options: FormatOptions = {}, engine: Engine = engineOf(options),
): boolean {
  if (written === expected) return true
  if (withoutBackslashes(written) !== withoutBackslashes(expected) || !sameLosses()) return false
  if (!engine.sameTree(written, expected) || !engine.stable(written)) return false
  return ![...bareSources(expected, written)].some((bare) => engine.sameTree(bare, expected))
}
