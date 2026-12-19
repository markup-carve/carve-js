// Project C2-W-094 onto text, UTF-16 units and the ASCII bytes used by the repair scans.
import type { DataReader, WriterCatalog } from './generate-writer-tables.ts'

interface Bracket {
  name: string
  host: boolean
  content: string
  glued_after?: string
  glued_after_any?: string[]
}

interface Atom {
  name: string
  opener?: string
  closer?: string
}

interface Lines {
  shapes: { name: string, sequence: { part: string, text?: string }[] }[]
  refs: { name: string, quotes?: string[] }[]
}

function named<T extends { name: string }>(rows: readonly T[], name: string): T {
  const found = rows.find(row => row.name === name)
  if (!found) throw new Error(`Missing parser row ${name}`)
  return found
}

function required(value: string | undefined, field: string): string {
  if (!value) throw new Error(`Missing bracket data for ${field}`)
  return value
}

function followersOf(brackets: Bracket[], atoms: Atom[]) {
  const follow = (name: string) => required(named(brackets, name).glued_after, name)
  const atom = named(atoms, follow('inline_link'))
  const tail = { opener: required(atom.opener, atom.name), closer: required(atom.closer, atom.name) }
  const brace = required(named(atoms, follow('span')).opener, 'span')
  const reference = follow('full_reference').charAt(0)
  const alternatives = named(brackets, 'image').glued_after_any
  if (!alternatives?.length) throw new Error('Missing image tails')
  const followers = alternatives.map(name => name === atom.name ? tail.opener : required(name[0], 'image'))
  return { tail, brace, reference, shortcut: [...new Set(followers)].join('') }
}

function bracketData(read: DataReader, catalog: WriterCatalog) {
  const { brackets } = JSON.parse(read('inline-brackets.json')) as { brackets: Bracket[] }
  const { atoms } = JSON.parse(read('inline-atoms.json')) as { atoms: Atom[] }
  const lines = JSON.parse(read('line-shapes.json')) as Lines
  const { sigils } = JSON.parse(read('inline-sigils.json')) as { sigils: { name: string, glued_after?: string }[] }
  const extension = required(named(sigils, 'inline_extension').glued_after, 'inline_extension')
  const pair = catalog.triggers('bracket_pair_with_tail')
  const open = catalog.row('bracket_opener', 'plain_pair').escape_target
  const close = pair.find(char => char !== open)
  const definition = named(lines.shapes, 'link_definition').sequence.find(part => part.text?.startsWith(close ?? ''))?.text
  const quotes = named(lines.refs, 'link_title').quotes
  if (!close || !pair.includes(open) || !definition || !quotes) throw new Error('Incomplete bracket data')
  const { tail, brace, reference, shortcut } = followersOf(brackets, atoms)
  // A full and a collapsed reference are alternate spellings of a link. An image has source, not child inlines.
  const owners = brackets.filter(row => row.host && row.content === 'inline' && !row.name.endsWith('_reference'))
    .map(row => row.name === 'inline_link' ? 'link' : row.name)
  const prefixes = catalog.kind('bracket_opener').predicates.flatMap(row =>
    row.when_glued_target_is_tree_node?.escape_target ?? [])
  const prefix = (name: string, kind = 'bracket_opener') =>
    required(catalog.row(kind, name).when_glued_target_is_tree_node?.escape_target, name)
  const note = catalog.row('bracket_opener', 'inline_footnote').opener
  const label = catalog.row('bracket_opener', 'footnote_reference').opener
  const run = (name: string) => catalog.row('inline_run', name).opener
  const tick = catalog.row('inline_run_with_count', 'code_span').opener
  const math = prefix('math_inline', 'inline_atom_prefix')
  const slash = run('backslash_escape')
  const across = tick + run('autolink') + brace + math + catalog.row('sigil_opener', 'inline_extension').opener
  const joining = [...new Set([slash, ...prefixes, math, tick])].join('')
  return { open, close, note, label, extension, caret: prefix('inline_footnote'), image: prefix('image'), prefixes, owners,
    tail, reference, brace, shortcut, quotes, definition, slash, tick, math, across, joining, angle: run('autolink'),
    comment: run('line_comment'), reserved: catalog.row('sigil_opener', 'mention').opener }
}

type Brackets = ReturnType<typeof bracketData>

// Escape both standalone punctuation and punctuation inside a regular expression class.
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replaceAll('-', '\\x2d')
}

function patterns(b: Brackets, dash: string): string[] {
  const open = literal(b.open)
  const close = literal(b.close)
  const slash = literal(b.slash)
  const alt = literal(b.caret + b.tail.opener + b.angle + b.tick + b.brace)
  const label = literal(b.label)
  return [
    `export const SHORTCUT_TAIL = /^[${literal(b.shortcut)}]/u`,
    `export const RESERVED_LABEL = /^[${literal(b.label.slice(1) + b.reserved)}]/u`,
    `export const BRACKET_OR_INVALID = /[\\0\\r${open}${close}\\uD800-\\uDFFF]/u`,
    `export const NESTED_NOTE = /^${literal(b.note)}[^${close}]*${open}/`,
    `export const COMMENT_BEFORE_BRACKET = /${literal(b.comment)}[^\\r\\n]*${open}/u`,
    `export const ALT_BRACKET_RISK = /[${alt}]|${close}${open}/u`,
    `export const DESTINATION_SPECIAL = /[${literal(b.tail.opener + b.tail.closer)}${slash}]/u`,
    `export const LITERAL_LABEL_DASH = /^(${slash}${label}[^${close}\\n]+${literal(b.definition)} )${slash}${literal(dash)}/gmu`,
  ]
}

export function bracketTables(read: DataReader, catalog: WriterCatalog, inline: readonly number[]): string[] {
  const b = bracketData(read, catalog)
  // The link resolver also handles the trademark opener. No other resolver can share its key.
  const key = b.tail.opener
  if (inline[key.charCodeAt(0)] && key !== catalog.row('smart_punctuation_run', 'trademark').opener[0]) {
    throw new Error(`Link tail collides with an inline resolver: ${key}`)
  }
  if (!inline[key.charCodeAt(0)]) throw new Error('Link tail must share the trademark resolver')
  const values = {
    BRACKET_OPEN: b.open, BRACKET_CLOSE: b.close, NOTE_PREFIX: b.caret, IMAGE_PREFIX: b.image,
    NOTE_OPEN: b.note, LABEL_OPEN: b.label, EMPTY_LABEL_END: b.label.slice(1) + b.close,
    LABEL_MARK: b.label.slice(1),
    TAIL_OPEN: b.tail.opener, TAIL_CLOSE: b.tail.closer, DESTINATION_ESCAPES: b.tail.opener + b.tail.closer + b.slash,
    TITLE_QUOTES: b.quotes.join(''), JOINING: b.joining, JOINING_OR_BRACE: b.joining + b.brace,
    CROSSING_ATOMS: b.across, ACROSS_OPENERS: b.open + b.across, ESCAPED_LABEL: b.slash + b.label,
    BRACKET_PREFIXES: b.prefixes.join(''),
    CODE_MARK: b.tick, MATH_PREFIX: b.math, ESCAPE_MARK: b.slash,
  }
  const codes = {
    BRACKET_OPEN_CODE: b.open, BRACKET_CLOSE_CODE: b.close, NOTE_CODE: b.caret, IMAGE_CODE: b.image,
    LABEL_CODE: b.label.slice(1), RESERVED_CODE: b.reserved, COMMENT_CODE: b.comment[0]!, ESCAPE_CODE: b.slash,
    EXTENSION_BRACKET: b.extension,
    LINK_OPEN: b.tail.opener, LINK_CLOSE: b.tail.closer, REFERENCE_OPEN: b.reference, ATTRIBUTE_OPEN: b.brace,
  }
  return [
    '/** C2-W-090, C2-W-094 and C2-W-097. The same bracket syntax for string and code unit scans. */',
    ...Object.entries(values).map(([name, value]) => `export const ${name} = ${JSON.stringify(value)}`),
    ...Object.entries(codes).map(([name, char]) => `export const ${name} = ${char.charCodeAt(0)}`),
    `export const BRACKETED: ReadonlySet<Node['type']> = new Set(${JSON.stringify(b.owners)})`,
    `export const CHAIN_OPENERS: ReadonlySet<Node['type']> = new Set(${JSON.stringify([...b.owners.filter(
      name => name !== 'inline_extension'), 'image'])})`,
    ...patterns(b, catalog.row('hyphen_run', 'hyphen_run').opener[0]!),
    '',
    ...bracketPredicates(b),
  ]
}

function bracketPredicates(b: Brackets): string[] {
  return [
    'export function isBracketMark(char: string | undefined): boolean {',
    '  return char === BRACKET_OPEN || char === BRACKET_CLOSE',
    '}',
    '',
    'export function isBracketCode(code: number | undefined): boolean {',
    '  return code === BRACKET_OPEN_CODE || code === BRACKET_CLOSE_CODE',
    '}',
    '',
    `export function isBracketPrefix(char: string | undefined): char is ${b.prefixes.map(c => JSON.stringify(c)).join(' | ')} {`,
    '  return char?.length === 1 && BRACKET_PREFIXES.includes(char)',
    '}',
    '',
    'export function isBracketPrefixCode(code: number | undefined): boolean {',
    `  return ${b.prefixes.map(char => `code === ${char.charCodeAt(0)}`).join(' || ')}`,
    '}',
    '',
    'export function isBracketTail(code: number | undefined): boolean {',
    '  return code === LINK_OPEN || code === REFERENCE_OPEN || code === ATTRIBUTE_OPEN',
    '}',
    '',
    'export function joinsMarkup(last: string, behind: string): boolean {',
    '  if (last === ESCAPE_MARK || last === CODE_MARK) return behind !== ""',
    '  return behind.startsWith(last === MATH_PREFIX ? CODE_MARK : BRACKET_OPEN)',
    '}',
    '',
  ]
}
