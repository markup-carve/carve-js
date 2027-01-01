// Generated from the inline data files in data/ by scripts/generate-inline.ts. Do not edit.

export const CLASS_SCHEME_FIRST = 1
export const CLASS_SCHEME_REST = 2
export const CLASS_URL_BODY = 4
export const CLASS_EMAIL_LOCAL = 8
export const CLASS_EMAIL_DOMAIN = 16
export const CLASS_EMAIL_LAST = 32
export const CLASS_RAW_FIRST = 64
export const CLASS_RAW_REST = 128
export const CLASS_EXTENSION_FIRST = 256
export const CLASS_EXTENSION_REST = 512
export const CLASS_SYMBOL_FIRST = 1024
export const CLASS_SYMBOL_REST = 2048
export const CLASS_MENTION = 4096
export const CLASS_NAME = 8192
export const CLASS_KEY_FIRST = 16384
export const CLASS_KEY_REST = 32768
export const CLASS_BARE_KEY_FIRST = 65536
export const CLASS_LANGUAGE = 131072
export const CLASS_VALUE_END = 262144
export const CLASS_BRACED_MARK = 524288
export const CLASS_QUOTE_OPENS_AFTER = 1048576
export const CLASS_QUOTE_READS_NEXT = 2097152
export const CLASS_QUOTE_CLOSES_BEFORE = 4194304
export const CLASS_QUOTE_READS_PUNCTUATION = 8388608
export const CLASS_SMART_TRIGGER = 16777216

/** The classes of each ASCII character. */
export const CHARACTER_CLASSES: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 262144, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  262144, 20971524, 17039360, 4, 4, 4, 4, 17039364, 17825796, 4194308, 524292, 17304606, 4718596, 17350302, 20971550, 524292,
  179870, 179870, 179870, 179870, 179870, 179870, 179870, 179870, 179870, 179870, 15728644, 4194308, 16777216, 20447236, 16777216, 4194308,
  4, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143,
  262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 1048580, 262144, 4194308, 524288, 588700,
  0, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143,
  262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 262143, 1048576, 262144, 262144, 524292, 0,
]

export const SMART_APOSTROPHE = 0
export const SMART_ELLIPSIS = 1
export const SMART_EM_DASH = 2
export const SMART_EN_DASH = 3
export const SMART_GREATER_THAN_OR_EQUAL = 4
export const SMART_LEFT_DOUBLE_QUOTE = 5
export const SMART_LEFT_RIGHT_ARROW = 6
export const SMART_LEFT_RIGHT_DOUBLE_ARROW = 7
export const SMART_LEFT_SINGLE_QUOTE = 8
export const SMART_LEFTWARDS_ARROW = 9
export const SMART_LEFTWARDS_DOUBLE_ARROW = 10
export const SMART_LESS_THAN_OR_EQUAL = 11
export const SMART_LONG_LEFT_RIGHT_ARROW = 12
export const SMART_LONG_LEFT_RIGHT_DOUBLE_ARROW = 13
export const SMART_LONG_LEFTWARDS_ARROW = 14
export const SMART_LONG_LEFTWARDS_DOUBLE_ARROW = 15
export const SMART_LONG_RIGHTWARDS_ARROW = 16
export const SMART_LONG_RIGHTWARDS_DOUBLE_ARROW = 17
export const SMART_NOT_EQUAL = 18
export const SMART_PLUS_MINUS = 19
export const SMART_RIGHT_DOUBLE_QUOTE = 20
export const SMART_RIGHT_SINGLE_QUOTE = 21
export const SMART_RIGHTWARDS_ARROW = 22
export const SMART_RIGHTWARDS_DOUBLE_ARROW = 23
export const SMART_TRADEMARK = 24

export const SMART_KIND_NAMES = [
  "apostrophe", "ellipsis", "em_dash", "en_dash", "greater_than_or_equal", "left_double_quote", "left_right_arrow",
  "left_right_double_arrow", "left_single_quote", "leftwards_arrow", "leftwards_double_arrow", "less_than_or_equal",
  "long_left_right_arrow", "long_left_right_double_arrow", "long_leftwards_arrow", "long_leftwards_double_arrow", "long_rightwards_arrow",
  "long_rightwards_double_arrow", "not_equal", "plus_minus", "right_double_quote", "right_single_quote", "rightwards_arrow",
  "rightwards_double_arrow", "trademark",
] as const
export const SMART_GLYPHS: readonly string[] = [
  "’", "…", "—", "–", "≥", "“", "↔", "⇔", "‘", "←", "⇐", "≤", "⟷", "⟺", "⟵", "⟸", "⟶", "⟹", "≠", "±", "”", "’", "→", "⇒", "™",
]
/** C2-A-098: the source of each kind, as SMART_KIND_NAMES orders them. */
export const SMART_SOURCES: readonly string[] = [
  "'", "...", "---", "--", ">=", "\"", "<-->", "<==>", "'", "<--", "<==", "<=", "<--->", "<===>", "<---", "<===", "--->", "===>", "!=",
  "+-", "\"", "'", "-->", "==>", "(tm)",
]

/** C2-I-115: each arrow spelling and its kind. */
export const SMART_ARROWS: ReadonlyMap<string, number> = new Map([
  ["--->", 16],
  ["-->", 22],
  ["<--", 9],
  ["<---", 14],
  ["<--->", 12],
  ["<-->", 6],
  ["<==", 10],
  ["<===", 15],
  ["<===>", 13],
  ["<==>", 7],
  ["===>", 17],
  ["==>", 23],
])
export const ARROW_MAX_BARS = 3

/** The replaced runs, the longest first, as [source, kind]. */
export const SMART_RUNS: readonly (readonly [string, number])[] = [
  ["(tm)", 24],
  ["...", 1],
  ["!=", 18],
  ["+-", 19],
  ["<=", 11],
  [">=", 4],
]

/** The marks of the braced forms, the node each makes, and the marks that are bare delimiters. */
export const BRACED_MARKS = "*+,-/=^_~"
export const BRACED_NODES: readonly string[] = [
  "strong", "insert", "subscript", "delete", "emphasis", "highlight", "superscript", "underline", "strike",
]
export const BARE_MARKS = "/*"

export const DEPTH_CAP = 200
