// Generated from the writer escape catalog, writer-repairs.json and parser data
// by scripts/generate-writer-tables.ts. Do not edit.

import { CHARACTER_CLASSES, CLASS_EXTENSION_FIRST, CLASS_EXTENSION_REST } from './inline-tables.ts'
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
export const RESERVED_LABEL = /^[@\^]/u
export const DEFINITION_PADDING = /^[\^]/u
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
export const ATTRIBUTE_START = /^[\.#][^\s\{\}]|^[A-Z_a-z][\x2d0-9A-Z_a-z\.:]*=/u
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

/** C2-I-014, C2-I-073, C2-I-096 and C2-W-125. Atom boundaries and run ownership. */
export const ANGLE_OPEN = "<"
export const ANGLE_CLOSE = ">"
export const ANGLE_END_CODE = 62
export const XREF_OPEN = "</#"
export const XREF_SLASH = 47
export const XREF_HASH = 35
export const URL_SEPARATOR = 58
export const EMAIL_SEPARATOR = 64
export const EMAIL_DOT = 46
export const CODE_UNIT = 96
export const MATH_CODE = 36
export const PADDED_OPEN = " `"
export const PADDED_CLOSE = "` "
export const HARD_BREAK_END = "\\\n"
export const INITIAL_CODE_RUN = /^`+/u
export const FINAL_CODE_RUN = /`+$/u
export const STARTS_CODE_RUN: ReadonlySet<Node['type']> = new Set(["code","raw_inline"])
export const CODE_END_TYPES: ReadonlySet<Node['type']> = new Set(["code","literal_inline","math"])
export function endsWithCodeRun(node: Node | undefined): boolean {
  return node !== undefined && node.attrs === undefined && CODE_END_TYPES.has(node.type)
}

export const CODE_LIKE: ReadonlySet<Node['type']> = new Set(["code","raw_inline","literal_inline","math"])
export const NUMBER_MARK = "#"
export const SNIPPET_CODE = 36
export const HEADING_MARK = "="
const SNIPPET_UNITS: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0,
  0, 0, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0,
]
export function isUseUnit(value: number): boolean {
  return value < 128 && SNIPPET_UNITS[value] === 1
}

export const CELL_PIPE = "|"
export const PIPE_CODE = 124
export const HEADER_SUFFIX = "="
export const ESCAPED_PIPE = "\\|"
export const SPAN_MARKS = {"rowspan":"^","colspan":"<"} as const
export function isSpanMark(text: string | undefined): boolean {
  return text === SPAN_MARKS.rowspan || text === SPAN_MARKS.colspan
}

/** C2-I-090 to C2-I-094. Sigil boundaries in text, planned units and repair probes. */
export const EXTENSION_MARK = ":"
export const QUALIFIED_SEPARATOR = "."
export const SYMBOL_END = 58
export const MENTION_MARK = "@"
export const TAG_MARK = "#"
export const NAME_DOT = 46
export const NAME_DEFERRED = 95
export const NAME_CHARACTER = /^[\p{L}\p{N}\x2d_]$/u
export const NAME_TAIL = /^[\x2d\.]+$/u
export function isNameEndPunctuation(code: number | undefined): boolean {
  return code === 45 || code === 95 || code === 46
}

export function isTrimmedNameEnd(code: number | undefined): boolean {
  return code === 45 || code === 46
}

export function blocksExtension(code: number | undefined): boolean {
  return code === 58
}

export function invalidExtensionEnd(code: number | undefined): boolean {
  return code === 45 || code === 95
}

export function invalidSymbolEnd(code: number | undefined): boolean {
  return code === 45
}

export function isExtensionNameChar(code: number): boolean {
  return code >= 0 && code < 128 && (CHARACTER_CLASSES[code]! & CLASS_EXTENSION_REST) !== 0
}

export function isExtensionStart(code: number): boolean {
  return code >= 0 && code < 128 && (CHARACTER_CLASSES[code]! & CLASS_EXTENSION_FIRST) !== 0
}

/** C2-W-095, C2-W-099 and C2-W-125. Run boundaries and repair offsets. */
export const HYPHEN_CODE = 45
export const DASH_OFFSET = 1
export const TREE_DASH_OFFSET = 0
export const BRACED_DASH_OFFSET = 2
export const EN_DASH = "--"
export const EM_DASH = "---"
export const DASH_START = "--"
export const ESCAPED_DASH = "\\-"
export const DOUBLE_DASH_RUN = "----"
export const ONLY_HYPHENS = /^\x2d+$/u
export const SINGLE_QUOTE = "'"
export const DOUBLE_QUOTE = "\""
export const LEFT_SINGLE = 8216
export const LEFT_DOUBLE = 8220
export function isQuoteRetryNeighbor(char: string | undefined): boolean {
  return char === "-" || char === "/"
}

export function isStraightQuote(char: string | undefined): boolean {
  return char === SINGLE_QUOTE || char === DOUBLE_QUOTE
}

export const PLUS_MARK = "+"
export const PLUS_CODE = 43
export const EQUAL_MARK = "="
export const EQUAL_CODE = 61
export const LESS_CODE = 60
export const GREATER_CODE = 62
export const GREATER_MARK = ">"
export const NOT_EQUAL = "!="
export const COMPARISON_STARTS = "!<>"
export const COMPARISON_NEIGHBORS = "!<>="
export const BEFORE_GREATER = "-=<"
export const AFTER_EQUAL = "=>"
export const AFTER_IMAGE_SIGIL = "`="
export const ELLIPSIS_MARK = "."
export const ELLIPSIS_CODE = 46
export const TRADEMARK_FIRST = "t"
export const TRADEMARK_SECOND = 109
export const RUN_CHARACTERS = "!=()+->.<"
export function startsComparison(text: string, at: number): boolean {
  return at >= 0 && text[at + 1] === EQUAL_MARK && COMPARISON_STARTS.includes(text[at]!)
}

/** Parser-linked opener predicates, with escape placement, from the pinned specification. */
export const OPENER_KINDS = [...OPENER_KINDS_A, ...OPENER_KINDS_B]
