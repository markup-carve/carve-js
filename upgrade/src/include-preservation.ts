import { parse } from '../../src/api.ts'
import { childNodes, type Node } from '../../src/ast.ts'
import { compareHtmlExact } from './compare.ts'
import { type Edit } from './edits.ts'
import { html01, html02 } from './engines.ts'
import { lineEnd, lineStart, lineText, readLines } from './source.ts'

interface IncludeRange { start: number, end: number, text: string }

function plainIncludeRanges(source: string, lines: ReturnType<typeof readLines>): IncludeRange[] | null {
  const found: IncludeRange[] = []
  for (let line = 1; line <= lines.count; line++) {
    const text = lineText(lines, line)
    if (!text.includes('{{')) {
      if (!/^[A-Za-z0-9 .,!?']*$/u.test(text)) return null
      continue
    }
    if (!/^ {0,3}\{\{[ \t].*\}\}[ \t]*$/u.test(text)
      || text.indexOf('}}') !== text.lastIndexOf('}}')
      || line > 1 && lineText(lines, line - 1).trim() !== '') return null
    const nodes = parse(text).children
    if (nodes.length !== 1 || nodes[0]?.type !== 'include') return null
    const start = lineStart(lines, line)
    const end = lineEnd(lines, line)
    found.push({ start, end, text: source.slice(start, end) })
  }
  return found
}

/** The source lines of 0.2 include nodes, including an attached attribute line. */
function includeRanges(source: string): IncludeRange[] {
  if (!source.includes('{{')) return []
  const lines = readLines(source)
  const plain = plainIncludeRanges(source, lines)
  if (plain !== null) return plain
  const found: IncludeRange[] = []
  const pending: Node[] = [...parse(source).children]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'include' && node.pos !== undefined) {
      // In 0.1 an adjacent definition term owns the next include-shaped line as literal text.
      if (node.pos.startLine > 1 && /^\s*::[ \t]+\S/u.test(lineText(lines, node.pos.startLine - 1))) continue
      const directive = lineText(lines, node.pos.endLine)
      // The old migration checks still own container-prefixed and internally closed runs.
      if (!/^ {0,3}\{\{[ \t]/u.test(directive) || directive.indexOf('}}') !== directive.lastIndexOf('}}')) continue
      const start = lineStart(lines, node.pos.startLine)
      const end = lineEnd(lines, node.pos.endLine)
      found.push({ start, end, text: source.slice(start, end) })
    }
    pending.push(...childNodes(node))
  }
  return found.sort((a, b) => a.start - b.start)
}

/** The 0.1 upgrader's no-resolver comparison must not rewrite a directive the 0.2 parser accepts. */
export function withoutIncludeEdits(source: string, edits: Edit[]): Edit[] {
  const ranges = includeRanges(source)
  if (ranges.length === 0) return edits
  return edits.filter((edit) => (edit.entry !== 'U-011' && edit.entry !== 'U-190') || !ranges.some(({ start, end }) =>
    edit.start < end && (edit.end > start || edit.start >= start)))
}

function masked(source: string, ranges: IncludeRange[]): string {
  let output = source
  for (const { start, end } of [...ranges].reverse()) output = output.slice(0, start) + ' '.repeat(end - start) + output.slice(end)
  return output
}

/** Whether every remaining HTML difference belongs to an unchanged include directive. */
export function includeExplainsMismatch(input: string, output: string): boolean {
  const before = includeRanges(input)
  if (before.length === 0) return false
  const after = includeRanges(output)
  if (before.length !== after.length || before.some((range, index) => range.text !== after[index]?.text)) return false
  if (input === output && plainIncludeRanges(input, readLines(input)) !== null) return true
  return compareHtmlExact(html01(masked(input, before)), html02(masked(output, after), false)).equal
}
