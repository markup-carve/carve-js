// A lint round whose escapes break one paragraph fails for the whole group. That paragraph alone can show it.
// The usual cause is a run of openers near the depth cap, where each escape shifts what the cap still lets in.
import { forEachSlot, type Node, type ParagraphNode } from './ast.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { hasLineEndCrs } from './write-line-end-cr.ts'
import { type Asked } from './write-pairs.ts'
import { chargeReadback, readUncharged } from './write-readback.ts'
import { markLosses, rollBackLosses, type Writer } from './write-state.ts'

/** The trial pays only where the paragraphs are a small part of the group. */
const MAX_SHARE = 1 / 4

/** Fewer marks than this in a paragraph cannot bring it near the cap. */
const MIN_MARKS = DEPTH_CAP / 2

/** In these a paragraph is written and read as alone. A hard-break div, a line block or a table is not one of them. */
const SAME_ALONE: ReadonlySet<string> = new Set(['list', 'list_item', 'block_quote', 'figure_group'])

function nearsCap(paragraph: ParagraphNode): boolean {
  let marks = 0
  const pending: Node[] = [paragraph]
  for (let node = pending.pop(); node !== undefined && marks < MIN_MARKS; node = pending.pop()) {
    if (node.type === 'text') marks += node.value.match(/[*/_~=[]/g)?.length ?? 0
    else forEachSlot(node, children => { for (const child of children) pending.push(child) })
  }
  return marks >= MIN_MARKS
}

/** The paragraphs near the depth cap that hold texts of `asked`, or null where the group is a paragraph itself. */
function askedParagraphs(group: readonly Node[], asked: Asked): Set<ParagraphNode> | null {
  if (group.length === 1 && group[0]?.type === 'paragraph') return null
  const found = new Set<ParagraphNode>()
  let left = asked.size
  const visit = (node: Node, paragraph: ParagraphNode | null, same: boolean): void => {
    if (left === 0) return
    if (node.type === 'text') {
      if (!asked.has(node)) return
      left--
      if (paragraph !== null) found.add(paragraph)
      return
    }
    const host = same && node.type === 'paragraph' ? node : paragraph
    const inside = same && SAME_ALONE.has(node.type)
    forEachSlot(node, children => { for (const child of children) visit(child, host, inside) })
  }
  for (const node of group) visit(node, null, true)
  return new Set([...found].filter(nearsCap))
}

/** How the caller writes blocks into the emptied lines of `w`, and tells whether they read back. */
interface Trial {
  write: (blocks: readonly Node[]) => void
  equal: (blocks: readonly Node[], read: readonly Node[], crEnds: boolean) => boolean
}

/** Which of `paragraphs` read back beside each other alone, or null where they do not read as one block each. */
function readAlone(w: Writer, { write, equal }: Trial, paragraphs: readonly ParagraphNode[], limit: number,
  sources: string[]): boolean[] | null {
  write(paragraphs)
  const source = `\n${w.lines.join('\n')}\n`
  if (source.length > limit) return null
  sources.push(source)
  const read = readUncharged(w, source).children
  if (read.length !== paragraphs.length) return null
  const crEnds = hasLineEndCrs(w)
  return paragraphs.map((node, at) => equal([node], read.slice(at, at + 1), crEnds))
}

/**
 * Whether the escapes of `asked`, which `w` already holds, break a paragraph that read back with `before`. The group then
 * does not read back either, and the caller charges the parse of it that it saves. False leaves the question open. The
 * caller writes the group anew.
 */
export function breaksAlone(w: Writer, group: readonly Node[], asked: Asked,
  { escapes: before, lines }: { escapes: Writer['escapes'], lines: readonly string[] }, trial: Trial): boolean {
  if (w.extensions.length > 0 || w.abbreviations.size > 0 || w.trialSpellings !== null || w.pass !== null) return false
  const paragraphs = askedParagraphs(group, asked)
  if (paragraphs === null || paragraphs.size === 0) return false
  const limit = MAX_SHARE * lines.reduce((total, line) => total + line.length + 1, 0)
  const { escapes, bracedAnyway, attempts, forms, glued } = w
  const losses = markLosses(w)
  const sources: string[] = []
  const alone = (choices: Writer['escapes']): boolean[] | null => {
    w.escapes = choices
    w.bracedAnyway = new Set(bracedAnyway)
    w.attempts = new Map(attempts)
    w.forms = new Map(forms)
    w.glued = new Set(glued)
    return readAlone(w, trial, [...paragraphs], limit, sources)
  }
  const after = alone(escapes)
  const kept = after?.includes(false) ? alone(before) : null
  const broken = kept?.some((held, at) => held && after?.[at] === false) === true
  Object.assign(w, { escapes, bracedAnyway, attempts, forms, glued })
  rollBackLosses(w, losses)
  // These parses save none (C2-W-133).
  if (!broken) for (const source of sources) chargeReadback(w, source)
  return broken
}
