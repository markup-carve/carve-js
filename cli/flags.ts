// The commands and flags of spec/0.2/tooling.md, read from data/cli.json, and the engine's own (C2-T-003).
import cli from '../data/cli.json' with { type: 'json' }
import { reportReplaces } from './same-file.ts'

export type Command = 'render' | 'ast' | 'fmt' | 'diagnostics' | 'upgrade' | 'migrate-ast' | 'import' | 'lint' | 'fix' | 'flatten' | 'diff' | 'merge'
export type ValueKind = 'switch' | 'enum' | 'json' | 'path' | 'file' | 'code' | 'count' | 'string'
export interface Flag {
  name: string
  commands: readonly Command[]
  kind: ValueKind
  values?: readonly string[]
  /** The option of the library the flag sets (C2-T-010). */
  option?: string
  /** Every value is collected, as for `--allow-loss` (C2-T-009). */
  repeatable?: boolean
  /** The one-letter form, as `-w` for `--write`. */
  short?: string
  /** What `--help` prints next to the flag, and where one command prints something else (C2-T-007). */
  help: string
  helpFor?: Readonly<Partial<Record<Command, string>>>
}

const ALL_COMMANDS: ReadonlySet<string> = new Set<Command>(['render', 'ast', 'fmt', 'diagnostics', 'upgrade', 'migrate-ast', 'import',
  'lint', 'fix', 'flatten', 'diff', 'merge'])

function isCommand(name: string | undefined): name is Command {
  return name !== undefined && ALL_COMMANDS.has(name)
}

/** C2-T-007: the commands of data/cli.json. */
export const COMMANDS: readonly Command[] = cli.commands.map((row) => row.name).filter(isCommand)
/** `diff` is the engine command beyond the catalog (C2-T-003). */
const ENGINE_COMMANDS: readonly Command[] = ['diff']

// C2-T-003, C2-T-033: the reference engine also imports Markdown, GFM and Djot.
const EXTRA_FROM = ['markdown', 'gfm', 'djot']
/** The flags of the engine commands `upgrade` and `diff`, which the catalog leaves to the engine (C2-T-003). */
const ENGINE_COMMAND_FLAGS: readonly Flag[] = [
  { name: 'check', commands: ['upgrade'], kind: 'switch', help: 'Write nothing; exit 1 if a file would change' },
  { name: 'write', commands: ['upgrade'], kind: 'switch', short: '-w', help: 'Replace the files instead of printing the result' },
  { name: 'json', commands: ['upgrade', 'diff'], kind: 'switch', help: 'Print a JSON report of the upgrade',
    helpFor: { diff: 'Print the patch as JSON instead of one line per change' } },
  { name: 'force', commands: ['upgrade'], kind: 'switch', help: 'Accepted for 0.1 scripts; has no effect' },
  { name: 'migrate', commands: ['upgrade'], kind: 'switch', help: 'First correct references that miss their target only by case' },
  { name: 'registered-extension', commands: ['upgrade'], kind: 'enum', values: ['wikilinks', 'samp'], repeatable: true,
    help: 'Extension the 0.1 host had registered; repeatable' },
]

type CatalogRow = (typeof cli.flags)[number] | (typeof cli.engine_flags)[number]

/** C2-T-049: a command with `flags_of` takes the flags of that command, except the flag named after itself. */
function commandsOf(row: CatalogRow): Command[] {
  const commands: Command[] = row.commands.filter(isCommand)
  for (const command of cli.commands) {
    const lender = 'flags_of' in command ? command.flags_of : undefined
    if (isCommand(lender) && commands.includes(lender) && isCommand(command.name) && command.name !== row.name &&
      !commands.includes(command.name)) commands.push(command.name)
  }
  return commands
}

function catalogFlag(row: CatalogRow): Flag {
  const flag: Flag = { name: row.name, commands: commandsOf(row), kind: row.kind as ValueKind, help: row.help }
  if ('help_for' in row) flag.helpFor = row.help_for
  if ('values' in row) flag.values = row.name === 'from' ? [...row.values, ...EXTRA_FROM] : row.values
  if ('option' in row) flag.option = row.option
  if ('repeatable' in row && row.repeatable === true) flag.repeatable = true
  if ('short' in row) flag.short = row.short
  return flag
}

/** C2-T-003: the further flags of this engine are the `engine_flags` rows that name it. */
const OWN_ENGINE_FLAGS = cli.engine_flags.filter((row) => row.engines.includes('carve-js'))

/** C2-T-007 to C2-T-010: every flag of every command; `help` and `version` are read before the others. */
export const FLAGS: readonly Flag[] = [
  ...cli.flags.filter((row) => row.name !== 'help' && row.name !== 'version').map(catalogFlag),
  ...OWN_ENGINE_FLAGS.map(catalogFlag),
  ...ENGINE_COMMAND_FLAGS,
]

const SHORT_FLAGS: ReadonlyMap<string, readonly Flag[]> = (() => {
  const byShort = new Map<string, Flag[]>()
  for (const flag of FLAGS) if (flag.short !== undefined) byShort.set(flag.short, [...byShort.get(flag.short) ?? [], flag])
  return byShort
})()

export interface ParsedArgs {
  command: Command
  files: string[]
  values: Record<string, unknown>
  help: boolean
  version: boolean
}

/** A command line the specification refuses: the category `usage` (C2-T-040). */
export class UsageError extends Error {}

const REMOVED_COMMANDS: Readonly<Record<string, string>> = {
  migrate: 'use import --from FORMAT',
  portability: 'the Djot portability command was removed in Carve 0.2',
  trace: 'the parser trace command was removed in Carve 0.2',
}

const REMOVED_FLAGS: Readonly<Record<string, string>> = {
  markdown: 'use --to markdown', md: 'use --to markdown', plain: 'use --to plain',
  'plain-text': 'use --to plain', ansi: 'use --to ansi', carve: 'use fmt',
  ast: 'use the ast command', 'from-json': 'use --from-ast',
  safe: 'raw HTML is off by default', 'no-raw-html': 'raw HTML is off by default',
  stamp: 'source stamps were removed in Carve 0.2', 'stamp-block': 'source stamps were removed in Carve 0.2',
  'from-djot': 'use --rules to enable djot- rules',
  portable: 'no replacement is needed',
  'caption-hints': 'caption-looking-paragraph is on by default',
  stdout: 'standard output is the default without --write',
}

function unknownFlag(name: string, command: Command): UsageError {
  const replacement = Object.hasOwn(REMOVED_FLAGS, name) ? REMOVED_FLAGS[name] : undefined
  return new UsageError(`unknown flag --${name} for ${command}${replacement ? `; ${replacement}` : ''}`)
}

function flagFor(command: Command, spelling: string): Flag | undefined {
  return FLAGS.find((flag) => flag.name === spelling && flag.commands.includes(command))
}

/** C2-T-010, C2-T-029: the value of a flag, refused with `usage` where it is not one the flag takes. */
function readValue(flag: Flag, input: string): unknown {
  if (flag.kind === 'path' || flag.kind === 'code' || flag.kind === 'string') return input
  if (flag.kind === 'count') {
    if (!/^\d+$/.test(input) || !Number.isSafeInteger(Number(input))) throw new UsageError(`--${flag.name} takes a count, not ${input}`)
    return Number(input)
  }
  if (flag.kind === 'enum') {
    if (!flag.values?.includes(input)) throw new UsageError(`bad value for --${flag.name}: ${input}`)
    return input
  }
  try { return JSON.parse(input) as unknown } catch { throw new UsageError(`bad JSON for --${flag.name}`) }
}

function switchOption(flag: Flag, negated: boolean, equals: number, parsed: ParsedArgs): boolean {
  if (flag.kind !== 'switch') return false
  if (equals >= 0) throw new UsageError(`--${flag.name} takes no value`)
  parsed.values[flag.name] = !negated
  return true
}

/** C2-T-009: a flag given twice takes its last value, and `--allow-loss` collects every value. */
function setValue(parsed: ParsedArgs, flag: Flag, value: string): void {
  if (flag.repeatable === true) {
    const collected = parsed.values[flag.name] as string[] | undefined
    parsed.values[flag.name] = [...(collected ?? []), value]
  } else parsed.values[flag.name] = readValue(flag, value)
}

function option(args: readonly string[], index: number, parsed: ParsedArgs): number {
  const arg = args[index] ?? ''
  const short = shortFlag(args, index, parsed)
  if (short !== null) return short
  if (!arg.startsWith('--')) throw new UsageError(`unknown flag ${arg}`)
  const equals = arg.indexOf('=')
  const name = arg.slice(2, equals < 0 ? undefined : equals)
  const negated = name.startsWith('no-')
  const flag = flagFor(parsed.command, negated ? name.slice(3) : name) ?? flagFor(parsed.command, name)
  if (flag === undefined) throw unknownFlag(name, parsed.command)
  const turnedOff = negated && flag.name !== name
  if (switchOption(flag, turnedOff, equals, parsed)) return index
  if (turnedOff) throw new UsageError(`unknown flag --${name} for ${parsed.command}`)
  const value = equals >= 0 ? arg.slice(equals + 1) : args[index + 1]
  if (value === undefined) throw new UsageError(`missing value for --${name}`)
  setValue(parsed, flag, value)
  return equals >= 0 ? index : index + 1
}

/** The `short` of a catalog row, as `-w` for `--write` and `-o FILE` for `--output FILE` (C2-T-030). */
function shortFlag(args: readonly string[], index: number, parsed: ParsedArgs): number | null {
  const arg = args[index] ?? ''
  const flag = SHORT_FLAGS.get(arg)?.find((entry) => entry.commands.includes(parsed.command))
  if (flag === undefined) return null
  if (flag.kind === 'switch') {
    parsed.values[flag.name] = true
    return index
  }
  const value = args[index + 1]
  if (value === undefined) throw new UsageError(`missing value for ${arg}`)
  setValue(parsed, flag, value)
  return index + 1
}

const COMMAND_WORDS: ReadonlySet<string> = new Set([...COMMANDS, ...ENGINE_COMMANDS])

function commandAt(arg: string | undefined): Command | undefined {
  return isCommand(arg) && COMMAND_WORDS.has(arg) ? arg : undefined
}

/** C2-T-016, C2-T-030, C2-T-033: the combinations a command refuses. */
function checkFormatCombinations(parsed: ParsedArgs): void {
  const values = parsed.values
  if (parsed.command === 'fmt' && values['check'] === true && values['diff'] === true) {
    throw new UsageError('--check cannot be combined with --diff')
  }
  if (values['write'] === true && (values['check'] === true || values['diff'] === true) && parsed.command === 'fmt') {
    throw new UsageError('--write cannot be combined with --check or --diff')
  }
}

/** C2-T-050: `--write` of `lint` needs `--fix`; `fix` is `lint --fix` (C2-T-049). */
function checkFixCombinations(parsed: ParsedArgs): void {
  const values = parsed.values
  if (parsed.command !== 'lint' && parsed.command !== 'fix') return
  if (values['llms'] === true && (values['json'] === true || values['fix'] === true)) {
    throw new UsageError('--llms cannot be combined with --json or --fix')
  }
  if (values['write'] === true && values['fix'] !== true) throw new UsageError('--write needs --fix')
  if (values['fix'] === true && values['json'] === true && values['write'] !== true) {
    throw new UsageError(`${parsed.command === 'fix' ? 'fix' : '--fix'} writes the source on standard output; --json needs --write`)
  }
}

function checkEngineCombinations(parsed: ParsedArgs): void {
  checkFixCombinations(parsed)
  const values = parsed.values
  const output = values['output']
  if (typeof output !== 'string') return
  if (parsed.command === 'fmt' && (values['write'] === true || values['check'] === true || values['diff'] === true)) {
    throw new UsageError('--output cannot be combined with --write, --check or --diff')
  }
}

/** The files the report flags name. */
export function reportPaths(values: ParsedArgs['values']): string[] {
  return [values['report-losses'], values['report-includes']]
    .filter((path): path is string => typeof path === 'string' && path !== '-')
}

/** C2-T-015, C2-T-053: a report never replaces an input, the output or the other report. */
function checkReportPaths(values: ParsedArgs['values'], files: readonly string[]): void {
  const reports = reportPaths(values)
  const [first, second] = reports
  if (first !== undefined && second !== undefined && reportReplaces(first, second, 'written')) {
    throw new UsageError('two reports cannot write the same path')
  }
  const output = values['output']
  for (const report of reports) {
    if (typeof output === 'string' && reportReplaces(report, output, 'written')) {
      throw new UsageError('--output and a report cannot write the same path')
    }
    const input = files.find((file) => file !== '-' && reportReplaces(report, file, 'input'))
    if (input !== undefined) throw new UsageError(`a report cannot replace the input ${input}`)
  }
}

/** The directory import of 0.1 `migrate --from markdown --directory` (C2-T-003): a source and an output directory, no files. */
function checkDirectoryCombinations(parsed: ParsedArgs): void {
  const values = parsed.values
  if (parsed.command !== 'import' || values['directory'] === undefined) return
  if (typeof values['output'] !== 'string') throw new UsageError('--directory needs --output DIR')
  if (values['from'] !== 'gfm' && values['from'] !== 'markdown') throw new UsageError('--directory imports --from gfm or markdown')
  if (parsed.files.length > 0) throw new UsageError('--directory takes no file')
  for (const name of ['adapter', 'raw-html', 'list-table', 'math', 'highlight', 'superscript', 'report-losses', 'allow-loss', 'max-render-losses']) {
    if (values[name] !== undefined) throw new UsageError(`--directory cannot be combined with --${name}`)
  }
}

function checkAstViewCombination(parsed: ParsedArgs): void {
  if (parsed.command === 'ast' && parsed.values['view'] === 'render' && parsed.values['envelope'] === true) {
    throw new UsageError('--envelope needs --view parsed')
  }
}

function checkCombinations(parsed: ParsedArgs, files: readonly string[]): void {
  checkFormatCombinations(parsed)
  checkEngineCombinations(parsed)
  checkDirectoryCombinations(parsed)
  checkAstViewCombination(parsed)
  const values = parsed.values
  if (values['color'] !== undefined && values['to'] !== 'ansi') throw new UsageError('--color needs --to ansi')
  if (values['from-ast'] === true && values['normalize'] === true) throw new UsageError('--normalize needs source input')
  checkReportPaths(values, files)
  if (values['write'] === true && files.includes('-')) throw new UsageError('--write cannot replace standard input')
  if (parsed.command === 'import' && values['from'] === undefined) throw new UsageError('import requires --from')
}

/** C2-T-007: the command of the first argument, which is always that command; `render` without one. */
function commandOf(args: readonly string[]): ParsedArgs {
  const name = args[0] ?? ''
  const replacement = Object.hasOwn(REMOVED_COMMANDS, name) ? REMOVED_COMMANDS[name] : undefined
  if (replacement !== undefined) throw new UsageError(`command ${name} was removed; ${replacement}`)
  const command = commandAt(name) ?? 'render'
  // C2-T-049: `fix` is `lint --fix` with the same flags.
  return { command, files: [], values: command === 'fix' ? { fix: true } : {}, help: false, version: false }
}

export function parseArgs(args: readonly string[]): ParsedArgs {
  const parsed = commandOf(args)
  const start = commandAt(args[0]) === undefined ? 0 : 1
  for (let index = start; index < args.length; index++) {
    const arg = args[index] ?? ''
    if (arg === '--help' || arg === '-h') parsed.help = true
    else if (arg === '--version' || arg === '-V') parsed.version = true
    else if (arg === '--') {
      parsed.files.push(...args.slice(index + 1))
      break
    } else if (arg !== '-' && arg.startsWith('-')) index = option(args, index, parsed)
    else parsed.files.push(arg)
  }
  if (!parsed.help && !parsed.version) checkCombinations(parsed, parsed.files.length === 0 ? ['-'] : parsed.files)
  return parsed
}

const HELP_COLUMN = 30

function helpLine(short: string | undefined, long: string, text: string): string {
  const left = `  ${short === undefined ? '    ' : `${short}, `}--${long}`
  return left.length > HELP_COLUMN - 2 ? `${left}\n${' '.repeat(HELP_COLUMN)}${text}` : left.padEnd(HELP_COLUMN) + text
}

function valueOf(flag: Flag): string {
  if (flag.kind === 'switch') return ''
  return flag.kind === 'enum' ? ` <${flag.values?.join('|')}>` : ` <${flag.kind}>`
}

function commandHelp(command: Command): string {
  return cli.commands.find((row) => row.name === command)?.help ?? 'Print the changes between the document trees of two files'
}

function catalogHelp(name: 'help' | 'version'): string {
  return cli.flags.find((row) => row.name === name)?.help ?? ''
}

/** The operands and the input note of the commands that take a fixed number of files. */
const FIXED_FILES: Readonly<Partial<Record<Command, readonly [string, string]>>> = {
  merge: ['[--json | --keep-layout] BASE OURS THEIRS', 'All three files are required.'],
  diff: ['[--json] OLD NEW', 'Both files are required.'],
}

/** `fix` takes the flags of `lint` (C2-T-049) but always refuses `--llms`, which C2-T-062 defines for `lint` alone. */
function showsFlag(command: Command, flag: Flag): boolean {
  return flag.commands.includes(command) && !(command === 'fix' && flag.name === 'llms')
}

/** C2-T-007: the flags by name with the texts of data/cli.json, then `--help` and `--version`. */
export function help(command: Command): string {
  const [operands, input] = FIXED_FILES[command] ?? ['[FLAG...] [FILE...]', 'Use - or omit FILE to read standard input.']
  const flags = FLAGS.filter((flag) => showsFlag(command, flag)).sort((a, b) => a.name < b.name ? -1 : 1)
  const lines = [`Usage: carve ${command} ${operands}`, '', `${commandHelp(command)}.`, input, '', 'Flags:',
    ...flags.map((flag) => helpLine(flag.short, `${flag.name}${valueOf(flag)}`, flag.helpFor?.[command] ?? flag.help)),
    helpLine('-h', 'help', catalogHelp('help')), helpLine('-V', 'version', catalogHelp('version'))]
  if (flags.some((flag) => flag.name === 'write')) lines[3] = `${input.slice(0, -1)}; --write needs a file.`
  const example = flags.find((flag) => flag.kind === 'switch')
  if (example !== undefined) lines.push('', `A flag without a value, except --help and --version, also has a --no- form that turns it off,\nsuch as --no-${example.name}.`)
  // cli/main.ts runs `git` before the arguments are parsed, so it is no `Command`.
  lines.push('', `Commands: ${[...COMMANDS, ...ENGINE_COMMANDS, 'git'].join(', ')}`)
  return `${lines.join('\n')}\n`
}
