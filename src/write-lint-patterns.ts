// Exact patterns from data/lint-model.json, checked against the pinned rules by the writer tests.
// Keeping them here lets the core writer run without the lint package, settings or controls.
const PREFIX = String.raw`^(?:[^<]|(?:<<)*(?:<<(?:[^<]|$)|<(?:[^!<]|$|!(?:[^-]|$)|!-(?:[^-]|$)|` +
  String.raw`!--(?:[^-\n\r\u{2028}\u{2029}]|-[^-\n\r\u{2028}\u{2029}]|--+[^->\n\r\u{2028}\u{2029}])*--+>)))*?<*`
const NAME = '</?[A-Za-z][A-Za-z0-9_:-]*'
const END = String.raw`(?:\s[^<>]*)?/?>`
export const TAG = new RegExp(`${PREFIX}(?<tag>${NAME}${END})`, 'u')
// Also capture a tag that will be complete if its next opening angle becomes masked.
export const TAG_OR_PREFIX = new RegExp(String.raw`${PREFIX}(?<tag>${NAME}(?:${END}|\s[^<>]*(?=<)))`, 'u')
export const OPENER = new RegExp(
  String.raw`(?<b>^|[\s(\[]|(?:^|[^\\])(?:\\\\)*\\\{)(?<d>[*/])[A-Za-z0-9_]`, 'g')
export const BEFORE_ATTRS = new RegExp(
  String.raw`(?:^|[^\\])(?:\\\\)*(?<m>[*/_~=])(?<run>(?<blk>\{(?:[^{}"'\\\n]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|` +
  String.raw`\\[\s\S])*\})(?:\{(?:[^{}"'\\\n]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\\[\s\S])*\})*)`, 'gd')
