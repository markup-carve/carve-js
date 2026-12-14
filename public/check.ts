// Option checks of the public calls that the engine does not check itself (C2-H-137: an unknown option is refused).
import { CarveOptionError, readOptions, unreadOption } from '../src/options.ts'
import { NULL_DEFAULTS, OPTION_STAGES } from '../src/option-tables.ts'
import { type Call, callReads } from '../src/call-stages.ts'
import { type Labels } from '../src/options.ts'
import { validateAlignmentClasses, type AlignmentClasses } from '../import/src/html-alignment-classes.ts'

/** The importer stores labels as a string map after the public key check. */
export function labelRecord(labels: Readonly<Labels>): Readonly<Record<string, string>>
export function labelRecord(labels: Readonly<Labels> | undefined): Readonly<Record<string, string>> | undefined
export function labelRecord(labels: Readonly<Labels> | undefined): Readonly<Record<string, string>> | undefined {
  if (labels === undefined) return undefined
  return Object.fromEntries(Object.entries(labels).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
}

export type OptionKind = 'boolean' | 'string' | 'count' | 'extensions' | 'extension-names' | 'layout' | 'annotations'
  | 'losses' | 'labels' | 'ids' | 'alignment-classes'

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function checkExtensionNames(name: string, value: unknown): void {
  if (!Array.isArray(value) || !value.every(item => item === 'wikilinks' || item === 'samp')) {
    throw new CarveOptionError(name, 'expected a list of wikilinks or samp')
  }
}

function checkCount(name: string, value: unknown): void {
  if (value === null && NULL_DEFAULTS.includes(name)) return
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new CarveOptionError(name, 'not a count')
}

function checkIds(name: string, value: readonly string[]): void {
  if (!Array.isArray(value) || !value.every(id => typeof id === 'string' && id !== '' && !/\s/u.test(id))) {
    throw new CarveOptionError(name, 'not a list of ids')
  }
}

function checkValue(name: string, kind: OptionKind, value: unknown): void {
  switch (kind) {
    case 'boolean':
      if (typeof value !== 'boolean') throw new CarveOptionError(name, 'not a boolean')
      return
    case 'string':
      if (typeof value !== 'string') throw new CarveOptionError(name, 'not a string')
      return
    case 'count':
      checkCount(name, value)
      return
    case 'extensions':
      readOptions({ extensions: value }, 'parse')
      return
    case 'extension-names':
      checkExtensionNames(name, value)
      return
    case 'losses':
      readOptions({ [name]: value }, 'render')
      return
    case 'labels':
      readOptions({ labels: value }, 'render')
      return
    case 'alignment-classes':
      validateAlignmentClasses(value as AlignmentClasses)
      return
    case 'layout':
      // C2-W-001: the writer reads the sidecar and refuses it with CarveLayoutError.
      return
    case 'annotations':
      return
    case 'ids':
      checkIds(name, value as readonly string[])
      return
  }
}

/**
 * Refuses an options value that is not an object, an unknown name, or a value of the wrong kind. With `call`, an
 * option of data/options.json is refused unless a stage of that call reads it (C2-T-005); `kinds` gives the value check.
 */
export function checkOptions(options: unknown, kinds: Readonly<Record<string, OptionKind>>, call?: Call): void {
  if (options === undefined) return
  if (!isPlainObject(options)) throw new CarveOptionError('options', 'not an object')
  for (const [name, value] of Object.entries(options)) {
    if (call !== undefined && OPTION_STAGES.has(name) && !callReads(call, name)) throw unreadOption(name, `not an option of ${call}`)
    const kind = kinds[name]
    if (kind === undefined) throw unreadOption(name)
    if (value !== undefined) checkValue(name, kind, value)
  }
}
