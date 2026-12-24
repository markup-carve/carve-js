// A lint round whose escapes break one paragraph fails for the whole group. That paragraph alone can show it.
import { forEachSlot, type Node, type ParagraphNode } from './ast.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { type Asked } from './write-pairs.ts'
import { groupEqual } from './write-plan-readback.ts'
import { readUncharged } from './write-readback.ts'
import { resetLines } from './write-repair-state.ts'
import { markLosses, rollBackLosses, type Writer } from './write-state.ts'

/** The trial pays only where the paragraphs are a small part of the group. */
const MAX_SHARE = 1 / 4

/** The paragraphs that hold the texts of `asked`, or null where the group is a paragraph itself. */
function askedParagraphs(group: readonly Node[], asked: Asked): Set<ParagraphNode> | null {
  if (group.length === 1 && group[0]?.type === 'paragraph') return null
  const found = new Set<ParagraphNode>()
  let left = asked.size
  const visit = (node: Node, paragraph: ParagraphNode | null): void => {
    if (left === 0) return
    if (node.type === 'text') {
      if (!asked.has(node)) return
      left--
      if (paragraph !== null) found.add(paragraph)
      return
    }
    const host = node.type === 'paragraph' ? node : paragraph
    forEachSlot(node, children => { for (const child of children) visit(child, host) })
  }
  for (const node of group) visit(node, null)
  return found
}

/** Which of `paragraphs` read back beside each other alone, or null where they do not read as one block each. */
function readAlone(w: Writer, paragraphs: readonly ParagraphNode[], limit: number): boolean[] | null {
  resetLines(w)
  writeBlocks(w, paragraphs, '', 0, false)
  const source = `\n${w.lines.join('\n')}\n`
  if (source.length > limit) return null
  const read = readUncharged(w, source).children
  return read.length === paragraphs.length ? paragraphs.map((node, at) => groupEqual(w, [node], read.slice(at, at + 1))) : null
}

/**
 * Whether the escapes of `asked`, which `w` already holds, break a paragraph that read back with `before`. The group then
 * does not read back either. False leaves the question open. The caller writes the group anew.
 */
export function breaksAlone(w: Writer, group: readonly Node[], asked: Asked, before: Writer['escapes'],
  lines: readonly string[]): boolean {
  if (w.extensions.length > 0 || w.abbreviations.size > 0 || w.trialSpellings !== null || w.pass !== null) return false
  const paragraphs = askedParagraphs(group, asked)
  if (paragraphs === null || paragraphs.size === 0) return false
  const limit = MAX_SHARE * lines.reduce((total, line) => total + line.length + 1, 0)
  const { escapes, bracedAnyway, attempts, forms, glued } = w
  const losses = markLosses(w)
  const alone = (choices: Writer['escapes']): boolean[] | null => {
    w.escapes = choices
    w.bracedAnyway = new Set(bracedAnyway)
    w.attempts = new Map(attempts)
    w.forms = new Map(forms)
    w.glued = new Set(glued)
    return readAlone(w, [...paragraphs], limit)
  }
  const after = alone(escapes)
  const kept = after?.includes(false) ? alone(before) : null
  const broken = kept?.some((held, at) => held && after?.[at] === false) === true
  Object.assign(w, { escapes, bracedAnyway, attempts, forms, glued })
  rollBackLosses(w, losses)
  return broken
}
