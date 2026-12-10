// The closing mark of each node that has one; a leaf module, so the writer's repair modules can share it.

/** The closing mark of each node that has one, for the escape of that mark in its content (C2-W-093). */
export const CLOSING_MARKS: ReadonlyMap<string, string> = new Map([
  ['emphasis', '/'], ['strong', '*'], ['underline', '_'], ['strike', '~'], ['highlight', '='], ['superscript', '^'], ['subscript', ','],
  ['insert', '+'], ['delete', '-'], ['span', ']'], ['link', ']'], ['inline_footnote', ']'], ['inline_extension', ']'],
])
