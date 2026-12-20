// Exact patterns from data/lint-model.json, checked against the pinned rules by the writer tests.
// Keeping them here lets the core writer run without the lint package, settings or controls.
export const TAG = new RegExp(
  String.raw`^(?:[^<]|(?:<<)*(?:<<(?:[^<]|$)|<(?:[^!<]|$|!(?:[^-]|$)|!-(?:[^-]|$)|!--(?:[^-\n\r\u{2028}\u{2029}]|-[^-\n\r\u` +
  String.raw`{2028}\u{2029}]|--+[^->\n\r\u{2028}\u{2029}])*--+>)))*?<*(?<tag></?[A-Za-z][A-Za-z0-9_:-]*(?:\s[^<>]*)?/?>)`, 'u')
export const OPENER = new RegExp(
  String.raw`(?<b>^|[\s(\[]|(?:^|[^\\])(?:\\\\)*\\\{)(?<d>[*/])[A-Za-z0-9_]`, 'g')
export const BEFORE_ATTRS = new RegExp(
  String.raw`(?:^|[^\\])(?:\\\\)*(?<m>[*/_~=])(?<run>(?<blk>\{(?:[^{}"'\\\n]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|` +
  String.raw`\\[\s\S])*\})(?:\{(?:[^{}"'\\\n]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\\[\s\S])*\})*)`, 'gd')
