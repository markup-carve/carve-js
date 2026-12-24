// The verbatim values of the inline nodes in a pipe table cell, which the lines and pipes of the row end (C2-B-169).
import type { CommentNode, CriticCommentNode, Node } from './ast.ts'
import { separatorPipes } from './lines.ts'
import { ALL_PIPES, IN_CELL, PIPED_CELL } from './write-inline-flags.ts'
import { lose, type RepairWriter } from './write-state.ts'
import { CELL_PIPE, ESCAPE_MARK } from './write-tables.ts'

/**
 * C2-W-067, C2-I-120: no form crosses a row of a pipe table, so a value with a line feed has no spelling in a cell;
 * a space stands in place of each line feed, and the loss is reported (C2-W-117).
 */
export function cellValue(w: RepairWriter, node: Node, value: string, flags: number): string {
  if ((flags & IN_CELL) === 0 || !value.includes('\n')) return value
  lose(w, node, 'value')
  return value.replaceAll('\n', ' ')
}

/**
 * C2-B-169, C2-W-117: the cells of a row are split before their content is read, so a pipe in a verbatim value that would
 * end its cell takes a backslash, which the value `field` then holds too. `writtenRow` asks for it where the row splits.
 */
export function cellPipes(w: RepairWriter, node: Node, written: string, flags: number, field: string): string {
  if ((flags & IN_CELL) === 0 || (flags & (PIPED_CELL | ALL_PIPES)) === 0 || !written.includes(CELL_PIPE)) return written
  const pipes = (flags & ALL_PIPES) === 0 ? separatorPipes(written, 0, written.length) : barePipes(written)
  if (pipes.length === 0) return written
  lose(w, node, field)
  let from = 0
  let out = ''
  for (const pipe of pipes) {
    out += `${written.slice(from, pipe)}${ESCAPE_MARK}`
    from = pipe
  }
  return out + written.slice(from)
}

function barePipes(value: string): number[] {
  return [...value.matchAll(/(\\*)\|/gu)].flatMap(({ index, 1: slashes = '' }) => slashes.length % 2 === 0 ? [index + slashes.length] : [])
}

export function commentValue(w: RepairWriter, node: CommentNode | CriticCommentNode, flags: number): string {
  return cellPipes(w, node, cellValue(w, node, node.value, flags), flags, 'value')
}
