// Exact patterns from data/lint-model.json and data/lint-model-ahead.json, checked against the pinned rules by the writer tests.
// Keeping them here lets the core writer run without the lint package, settings or controls.
const PREFIX = String.raw`^(?:[^<]|(?:<<)*(?:<<(?:[^<]|$)|<(?:[^!<]|$|!(?:[^-]|$)|!-(?:[^-]|$)|` +
  String.raw`!--(?:[^-\n\r\u{2028}\u{2029}]|-[^-\n\r\u{2028}\u{2029}]|--+[^->\n\r\u{2028}\u{2029}])*--+>)))*?<*`
const NAME = '</?[A-Za-z][A-Za-z0-9_:-]*'
const END = String.raw`(?:[ \t][^<>]*)?/?>`
export const TAG = new RegExp(`${PREFIX}(?<tag>${NAME}${END})`, 'u')
// Also capture a tag that will be complete if its next opening angle becomes masked.
export const TAG_OR_PREFIX = new RegExp(String.raw`${PREFIX}(?<tag>${NAME}(?:${END}|[ \t][^<>]*(?=<)))`, 'u')
export const OPENER = new RegExp(
  String.raw`(?<b>^|[\s(\[]|(?:^|[^\\])(?:\\\\)*\\\{)(?<d>[*/])[A-Za-z0-9_]`, 'g')
// The catalog's `\s` stands for inline whitespace beside a mark: a space, a tab, a line break or a no-break space.
const INLINE_SPACE = String.raw` \t\n\u00a0`
export const INLINE_OPENER = new RegExp(OPENER.source.replace(String.raw`[\s(`, () => `[${INLINE_SPACE}(`), 'g')
export const BEFORE_ATTRS = new RegExp(
  String.raw`(?:^|[^\\])(?:\\\\)*(?<m>[*/_~=])(?<run>(?<blk>\{(?:[^{}"'\\\n]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|` +
  String.raw`\\[\s\S])*\})(?:\{(?:[^{}"'\\\n]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\\[\s\S])*\})*)`, 'gd')
/** `unclosed-inline-emphasis` skips a slash before one last word of its paragraph. */
export const PATH_WORD = new RegExp(String.raw`^/\w+[.!?,;:]*[${INLINE_SPACE}]*$`)
/** The fence openers of `block-marker-as-text`. Only a space or a tab parts a colon run from its word. */
export const FENCE_TEXT = /^(?:~~~|:{3,}[^ \t])/
