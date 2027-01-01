// Where a Markdown text starts with frontmatter. The importer reads it by this rule, and the Markdown export keeps the
// start of a text without frontmatter from matching it.

/**
 * micromark-extension-frontmatter 2.0.0 tries an opening fence as a concrete construct up to the end of the input, so an
 * unclosed `---` on the first line kept the document from opening any list or quote. It runs only on a closed one.
 * In the repeat a line end must match in one way only. `\r\n?|\n` splits a CRLF in two ways: exponential time.
 */
const CLOSED_FRONTMATTER = /^\uFEFF?(---|\+\+\+)[ \t]*(?:\r\n?|\n)(?:[^\n\r]*(?:\r?\n|\r(?!\n)))*?\1[ \t]*(?:\r\n?|\n|$)/u
const YAML_MAPPING_KEY = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s\-[{"'#][^:\r\n]*):(?:[ \t]|$)/u

/** The three typed openers supported by 0.1 Markdown import, closed by a bare `---`. */
export const TYPED_FRONTMATTER = /^\uFEFF?(--- ?(yaml|toml|json))[ \t]*(?:\r\n?|\n)(?:[^\n\r]*(?:\r?\n|\r(?!\n)))*?---[ \t]*(?:\r\n?|\n|$)/u

function frontmatterBodyStart(input: string): number {
  let at = (input.charCodeAt(0) === 0xFEFF ? 1 : 0) + 3
  while (input[at] === ' ' || input[at] === '\t') at++
  if (input[at] === '\r') at++
  if (input[at] === '\n') at++
  return at
}

/** The #2799 shape test applies to an ambiguous bare dash fence, never to an explicit format. */
export function closedFrontmatter(input: string): boolean {
  if (!CLOSED_FRONTMATTER.test(input)) return false
  if (input.startsWith('+++', input.charCodeAt(0) === 0xFEFF ? 1 : 0)) return true
  let at = frontmatterBodyStart(input)
  while (at < input.length) {
    let end = at
    while (end < input.length && input[end] !== '\r' && input[end] !== '\n') end++
    const line = input.slice(at, end)
    if (/^---[ \t]*$/u.test(line)) return false
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      at = end + (input[end] === '\r' && input[end + 1] === '\n' ? 2 : 1)
      continue
    }
    return YAML_MAPPING_KEY.test(line)
  }
  return false
}

/** Whether an import takes the start of the Markdown `text` as frontmatter. */
export function opensFrontmatter(text: string): boolean {
  return TYPED_FRONTMATTER.test(text) || closedFrontmatter(text)
}
