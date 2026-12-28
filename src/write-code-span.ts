import type { CodeNode, Node } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import { lose, type RepairWriter } from './write-state.ts'
import { CODE_MARK, CODE_UNIT } from './write-tables.ts'
/** The lengths of backtick runs already present in a code value. */
function runLengths(value: string): number[] {
  const lengths: number[] = []
  let run = 0
  for (let at = 0; at <= value.length; at++) {
    if (at < value.length && value.charCodeAt(at) === CODE_UNIT) run++
    else {
      if (run > 0) lengths[run] = 1
      run = 0
    }
  }
  return lengths
}

/** C2-W-077: choose the shortest unused delimiter and pad backtick edges. */
export function codeSpan(value: string): string {
  const taken = runLengths(value)
  let length = 1
  while (taken[length] !== undefined) length++
  const run = CODE_MARK.repeat(length)
  const open = value.startsWith(CODE_MARK) ? ' ' : ''
  const close = value.endsWith(CODE_MARK) ? ' ' : ''
  return `${run}${open}${value}${close}${run}`
}

/**
 * C2-W-016, C2-W-117: a blank line ends the block, so a space stands in place of each line feed of the blank lines in a
 * code value. The first line stands behind the opening run and the last one before the closing run, so neither is blank.
 */
export function joinBlankLines(value: string): string {
  if (!value.includes('\n')) return value
  const lines = value.split('\n')
  const isBlank = (at: number): boolean => at > 0 && at < lines.length - 1 && /^[ \t]*\r?$/u.test(lines[at] ?? '')
  return lines.map((line, at) => at === 0 ? line : `${isBlank(at - 1) || isBlank(at) ? ' ' : '\n'}${line}`).join('')
}

/** The value of `node` as it is written, which is reported where a blank line is joined. */
export function codeValue(w: RepairWriter, node: CodeNode): string {
  const value = joinBlankLines(node.value)
  if (value !== node.value) lose(w, node, 'value')
  return value
}

/** C2-W-112: the code span `nodes[at]` has the code span behind it glued to it, with no attribute block between. */
export function joinsNextCode(nodes: readonly Node[], at: number): boolean {
  const node = nodes[at]
  return node?.type === 'code' && nodes[at + 1]?.type === 'code' && braceBlock(node) === ''
}
