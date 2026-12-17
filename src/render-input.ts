// Render input checks shared by the tree and plain paragraph paths.
import type { DocumentNode } from './ast.ts'
import { sourceText } from './byte-source.ts'
import { CarveError } from './error.ts'
import type { Profile, Settings } from './options.ts'
import { utf8Length } from './positions.ts'
import { type ProfileRule, PROFILES } from './render-tables.ts'

/** C2-H-163: an input longer than the profile accepts. It is refused before it is parsed. */
export class CarveInputError extends CarveError {
  override readonly name = 'CarveInputError'
  /** The profile whose length limit the input exceeds. */
  readonly profile: Profile
  /** The most UTF-8 bytes the profile accepts. */
  readonly limit: number

  constructor(profile: Profile, limit: number) {
    super(`the input is longer than the ${limit} bytes the profile ${profile} accepts`)
    this.profile = profile
    this.limit = limit
  }
}

export const NO_PROFILE: ProfileRule = PROFILES.get('full')!
const MAX_BYTES_PER_UNIT = 3

export function profileRule(settings: Settings): ProfileRule {
  return PROFILES.get(settings.profile) ?? NO_PROFILE
}

/** C2-H-163: refuses a source that is longer than the profile accepts, in UTF-8 bytes. */
export function checkLength(src: string, settings: Settings): void {
  const limit = profileRule(settings).maxLength
  if (limit < 0 || src.length * MAX_BYTES_PER_UNIT <= limit) return
  if (src.length > limit || utf8Length(src) > limit) throw new CarveInputError(settings.profile, limit)
}

function isSupplied(input: string | Uint8Array | DocumentNode): input is DocumentNode {
  return typeof input !== 'string' && !(input instanceof Uint8Array)
}

// A single line of letters, marks, numbers, spaces and NULs has no block or inline opener.
// Checking this subset also avoids building positions solely to return an empty diagnostic list.
const PLAIN_PARAGRAPH = /^[\p{L}\p{M}\p{N} \u0000]+$/u

function trimTrailingSpaces(line: string): string {
  let end = line.length
  while (end > 0 && line.charCodeAt(end - 1) === 32) end--
  return end === line.length ? line : line.slice(0, end)
}

export function plainParagraph(input: string | Uint8Array | DocumentNode, settings: Settings): string | undefined {
  if (isSupplied(input) || settings.profile !== 'full' || settings.sourceLines || settings.roundtrip ||
    settings.extensions.length > 0) return undefined
  const source = sourceText(input)
  if (source.bytes !== null) return undefined
  const text = source.text
  if (text === '') return ''
  const line = text.endsWith('\n') ? text.slice(0, -1) : text
  if (line.includes('\n')) return undefined
  const value = trimTrailingSpaces(line)
  if (value.length === 0 || value.charCodeAt(0) === 32 || !PLAIN_PARAGRAPH.test(value)) return undefined
  checkLength(text, settings)
  return `<p>${value.replaceAll('\u0000', '\ufffd')}</p>`
}
