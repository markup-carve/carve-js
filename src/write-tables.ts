// Generated from data/conformance/writer-escape-tables.json
// by scripts/generate-writer-tables.ts. Do not edit.

import { isBoundarySpace, isWordCharacter } from './unicode.ts'
import type { Node } from './ast.ts'
import { OPENER_KINDS_A } from './write-opener-tables-a.ts'
import { OPENER_KINDS_B } from './write-opener-tables-b.ts'
export { REPAIR_PROCEDURE, REPAIR_CASES, REPAIR_FALLBACK } from './write-repair-tables.ts'

/** C2-W-093 to C2-W-098: 1 where an ASCII code can start an inline construct, the reader rules of C2-I behind it. */
export const INLINE_TRIGGERS: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 1,
  1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0,
]

/** C2-W-092: 1 where an ASCII code can start a block opener at the start of a content line. */
export const LINE_TRIGGERS: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0,
]

/** C2-W-095: the sources of smart punctuation that the reader replaces (C2-I-104 to C2-I-117). */
export const SMART_SOURCES: readonly string[] = [
  "!=", "\"", "'", "(tm)", "+-", "--", "---", "--->", "-->", "...", "<--", "<---", "<--->", "<-->", "<=", "<==", "<===", "<===>", "<==>",
  "===>", "==>", ">=",
]

export const BRACED_CLOSER_MARKS = "*+,-/=^_~"
export const ORDERED_DELIMITERS = ")."

/** C2-W-090, C2-W-094 and C2-W-097. The same bracket syntax for string and code unit scans. */
export const BRACKET_OPEN = "["
export const BRACKET_CLOSE = "]"
export const NOTE_PREFIX = "^"
export const IMAGE_PREFIX = "!"
export const NOTE_OPEN = "^["
export const LABEL_OPEN = "[^"
export const EMPTY_LABEL_END = "^]"
export const LABEL_MARK = "^"
export const TAIL_OPEN = "("
export const TAIL_CLOSE = ")"
export const DESTINATION_ESCAPES = "()\\"
export const TITLE_QUOTES = "\"'"
export const JOINING = "\\!^$`"
export const JOINING_OR_BRACE = "\\!^$`{"
export const CROSSING_ATOMS = "`<{$:"
export const ACROSS_OPENERS = "[`<{$:"
export const ESCAPED_LABEL = "\\[^"
export const BRACKET_PREFIXES = "!^"
export const CODE_MARK = "`"
export const MATH_PREFIX = "$"
export const ESCAPE_MARK = "\\"
export const BRACKET_OPEN_CODE = 91
export const BRACKET_CLOSE_CODE = 93
export const NOTE_CODE = 94
export const IMAGE_CODE = 33
export const LABEL_CODE = 94
export const RESERVED_CODE = 64
export const COMMENT_CODE = 37
export const ESCAPE_CODE = 92
export const EXTENSION_BRACKET = 91
export const LINK_OPEN = 40
export const LINK_CLOSE = 41
export const REFERENCE_OPEN = 91
export const ATTRIBUTE_OPEN = 123
export const BRACKETED: ReadonlySet<Node['type']> = new Set(["inline_extension","inline_footnote","link","span"])
export const CHAIN_OPENERS: ReadonlySet<Node['type']> = new Set(["inline_footnote","link","span","image"])
export const SHORTCUT_TAIL = /^[\(\[]/u
export const RESERVED_LABEL = /^[\^@]/u
export const BRACKET_OR_INVALID = /[\0\r\[\]\uD800-\uDFFF]/u
export const NESTED_NOTE = /^\^\[[^\]]*\[/
export const COMMENT_BEFORE_BRACKET = /%%[^\r\n]*\[/u
export const ALT_BRACKET_RISK = /[\^\(<`\{]|\]\[/u
export const DESTINATION_SPECIAL = /[\(\)\\]/u
export const LITERAL_LABEL_DASH = /^(\\\[\^[^\]\n]+\]: )\\\x2d/gmu

export function isBracketMark(char: string | undefined): boolean {
  return char === BRACKET_OPEN || char === BRACKET_CLOSE
}

export function isBracketCode(code: number | undefined): boolean {
  return code === BRACKET_OPEN_CODE || code === BRACKET_CLOSE_CODE
}

export function isBracketPrefix(char: string | undefined): char is "!" | "^" {
  return char?.length === 1 && BRACKET_PREFIXES.includes(char)
}

export function isBracketPrefixCode(code: number | undefined): boolean {
  return code === 33 || code === 94
}

export function isBracketTail(code: number | undefined): boolean {
  return code === LINK_OPEN || code === REFERENCE_OPEN || code === ATTRIBUTE_OPEN
}

export function joinsMarkup(last: string, behind: string): boolean {
  if (last === ESCAPE_MARK || last === CODE_MARK) return behind !== ""
  return behind.startsWith(last === MATH_PREFIX ? CODE_MARK : BRACKET_OPEN)
}

/** C2-W-093, C2-W-096 and C2-W-146. Delimiters, brace dispatch and lint pair candidates. */
export const MARK = {
  delete: "-",
  emphasis: "/",
  highlight: "=",
  insert: "+",
  strike: "~",
  strong: "*",
  subscript: ",",
  superscript: "^",
  underline: "_",
} as const
export const SLASH = 47
export const STAR = 42
export const UNDERLINE_CODE = 95
export const DASH_MARK = "-"
export const COMMENT_OPEN = "{%"
export const EDITORIAL_OPEN = "{#"
export const EDITORIAL_MARK = "#"
export const COMMENT_MARK = "%"
export const EDITORIAL_CODE = 35
export const REPAIR_MARKS = "/*-="
export const BRACED_CLOSER = /[\*\+,\x2d\/=\^_~]\}/
export const BRACED_PAIR = /\{[\/\*]/
export const NON_BRACE_OR_CARET = /[^\{\^]/
export const PAIR_MARKS = "~_=*"
export const ESCAPED_HEADER = "\\|="
export const PAIR_MARK = /[~_=\*]/
export const PAIR_RUN = /[~_=]|\*\*/
export const TABLE_PAIR_RUN = /[~_]|\*\*|(?:^|[^\|])=/
export function isBracedOpener(value: number): boolean {
  return value >= 0 && BLOCK_BRACED_MARKS.includes(String.fromCharCode(value))
}

export const DELIMITER_CODES: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1,
  0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0,
]
export const TEXT_OPENER_CODES: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 1, 0, 0, 1, 1, 1, 1,
  0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0,
]
export function isSmartQuoteCode(code: number): boolean {
  return code === 39 || code === 34
}

export const OPEN_BRACE = "{"
export const CLOSE_BRACE = "}"
export const BRACE_OPEN = 123
export const BRACE_CLOSE = 125
export const ATTR_EQUALS = "="
export const ATTR_EQUALS_CODE = 61
export const ATTR_QUOTE = "\""
export const ATTR_KEY_END = " \t={\""
export const NONBARE_KEY_STARTS = "_"
export const BLOCK_BRACED_MARKS = "*+,-/=^~"
export const AFTER_CODE_MARKS = "*+,-/^~"
export const ATTRIBUTE_START = /^[\.#][^\s\{\}]|^[A-Z_a-z][\x2d0-9A-Z_a-z:\.]*=/u
export const ATTRIBUTE_QUOTE_TEXT = /\{[^\{\}\n]*="\{$/u
export function isAttributeQuote(code: number): boolean {
  return code === 34 || code === 39
}

export function needsAttributeQuote(code: number): boolean {
  return code === 9 || code === 32 || code === 34 || code === 39 || code === 92 || code === 124 || code === 125
}

export function canOpenBare(before: number, after: number): boolean {
  return !isWordCharacter(before) && !isBoundarySpace(after)
}

export function canCloseBare(before: number, after: number): boolean {
  return !isBoundarySpace(before) && !isWordCharacter(after)
}

export function isBareMark(mark: string | undefined): boolean {
  return mark === "/" || mark === "*"
}

export function isBareCode(code: number): boolean {
  return code === 47 || code === 42
}

/** C2-W-092. Line-start and interruption tests for the planner, repairs and checks. */
export const ORDERED_DOT = "."
export const DOT_CODE = 46
export const PAREN_CODE = 41
export const ORDERED_DIGITS = 9
export const ORDERED_LETTERS = 9
export const UPPER_DOT_GAP = 2
export const ROMAN_LOWER = "cdilmvx"
export const ROMAN_UPPER = "CDILMVX"
export const ORDERED_INTERRUPT = /^[ \t]*(?:(?:1|[ai])[\.\)][ \t]+|[AI](?:\)[ \t]+|\.[ \t]{2,}))/u
export const DECIMAL_LINE = /^\d{1,9}[\.\)][ \t]/u
export function isOrderedDelimiter(char: string | undefined): boolean {
  return char?.length === 1 && ORDERED_DELIMITERS.includes(char)
}

export function isOrderedCode(code: number): boolean {
  return code === 46 || code === 41
}

export const LINE_FIRST = "!#$%*+-.:=>[^`{|"
export const HEADING_MAX = 6
export const BULLET_STAR = "*"
export const STAR_CODE = 42
export const BULLET_CODE = 45
export const CAPTION_MARK = "^"
export const CAPTION_CODE = 94
export const QUOTE_CODE = 62
export const COLON_MARK = ":"
export const COLON_CODE = 58
export const TERM_MARK = "::"
export const CONTINUATION_CODE = 43
export const ROW_CODE = 124
export const BLOCK_IMAGE_CODE = 33
export const INCLUDE_OPEN = "{{"
export const DEFINITION_END = 58
export const TASK_OPEN_CODE = 91
export const TASK_CLOSE_CODE = 93
export const CONTAINER_MARKS: ReadonlySet<number> = new Set([42,45,43,46,41,58,62])
export function isHeadingCode(code: number): boolean {
  return code === 35 || code === 61
}

export function isItemCode(code: number): boolean {
  return code === 42 || code === 45 || code === 46
}

export function isSpacedLineCode(code: number): boolean {
  return code === 62 || code === 94
}

export function isRepeatedLineCode(code: number): boolean {
  return code === 96 || code === 37
}

export const QUOTE_PREFIX = /^.*>[ \t]?/u
export const BLANK_IN_CONTAINERS = /^[ \t>]*\r?$/
export const QUOTE_CHAIN = /^(?:[ \t]*>)*/
export const CARET_LINE = /^\^ [ \t]*[^ \t]/
export const CARET_ALONE = /^\^ [ \t]*$/
export const COUNTER_MARK = /^[#=\*\x2d\+:>\|`%\^!\{]/u
export const DEFINITION_LINE = /^\[(?:\\.|[^\\\]])*\]:[ \t]/u
export const CODE_INTERRUPT = /^[ \t]*(?:%%|:::|#{1,6}[ \t]|[\*\x2d\+][ \t])/u
export const NEXT_LINE_CONTROL = /%% carve-lint-disable-next-line(?![^ ,])/
export const DIV_FENCE = ":::"
export const CODE_FENCE_MARK = "`"
export const COMMENT_FENCE = "%%%"
export const CODE_FENCE_CODE = 96
export const DIV_MIN = 3
export const CODE_MIN = 3
export const COMMENT_MIN = 3
export const BREAK_MIN = 3
export const FRONTMATTER_OPEN = "---"
export const FRONTMATTER_CLOSE = "---"
export const LINE_COMMENT = "%%"
export const DIV_PREFIX = /^:*/
export const BARE_DIV_LINE = /^[ \t]*:{3,}[ \t]*$/u
export const STANZA_FENCE = /\n[ \t]*(?:%{3,}|:{3,}[ \t]*\r?\n)/u

/** Parser-linked opener predicates, with escape placement, from the pinned specification. */
export const OPENER_KINDS = [...OPENER_KINDS_A, ...OPENER_KINDS_B]
