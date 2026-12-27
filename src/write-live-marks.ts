// Where the texts of a source stand, and which of their marks take a backslash (write-live-text.ts).
import { type DocumentNode, forEachSlot, type Node, SOURCE_ORDER } from './ast.ts'
import type { ByteCursor } from './positions.ts'
import { BRACKET_CLOSE, BRACKET_OPEN, ESCAPE_MARK } from './write-tables.ts'

/** A part of a source, as string offsets. */
interface Range {
  from: number
  to: number
}

/** A part outside the code spans, with the content of the span before it. */
interface OpenRange extends Range {
  code: string | null
}

interface BacktickRun {
  at: number
  length: number
  closer: BacktickRun | undefined
}

/** The ranges of `source[start, end)` outside its code spans, each with the content of the span before it. */
export function openRanges(source: string, start: number, end: number): OpenRange[] {
  const runs = [...source.slice(start, end).matchAll(/`+/gu)]
    .map(({ index, 0: { length } }): BacktickRun => ({ at: start + index, length, closer: undefined }))
  const nextOfLength = new Map<number, BacktickRun>()
  for (const run of [...runs].reverse()) {
    run.closer = nextOfLength.get(run.length)
    nextOfLength.set(run.length, run)
  }
  const ranges = []
  let from = start
  let code: string | null = null
  for (const { at, length, closer } of runs) {
    if (closer === undefined || at < from || source[at - 1] === ESCAPE_MARK) continue
    ranges.push({ from, to: at, code })
    from = closer.at + length
    code = source.slice(at + length, closer.at).replaceAll('\\|', '|')
  }
  ranges.push({ from, to: end, code })
  return ranges
}

/** The range of a text, and whether it stands in brackets of the tree: an escape of one bracket in them needs one of the other. */
interface TextRange extends Range {
  isBracketed: boolean
}

/** The openers and closing brackets of `source[from, to)` that no backslash escapes. */
function bareMarks(source: string, { from, to }: Range): number[] {
  return [...source.slice(from, to).matchAll(/\\.|[[\]{<]/gsu)]
    .filter(({ 0: found }) => found.length === 1).map(({ index }) => from + index)
}

/** The ranges of the texts in `root`, of its `live` nodes without children, as images, and of the labels of its `live` links. */
function textRanges(source: string, root: DocumentNode, live: ReadonlySet<Node>, cursor: ByteCursor): TextRange[] {
  const ranges: TextRange[] = []
  const pending: { node: Node, isBracketed: boolean }[] = [{ node: root, isBracketed: false }]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node, isBracketed } = next
    if (node.pos !== undefined && (node.type === 'text' || live.has(node))) {
      const to = cursor.stringOffset(node.pos.endOffset)
      const from = cursor.stringOffset(node.pos.startOffset)
      if (node.type === 'text' || !('children' in node)) ranges.push({ from, to, isBracketed })
      else if (node.type === 'link' && node.key !== undefined) {
        const label = source.slice(from, to).lastIndexOf('][') + 1
        if (label > 0) ranges.push({ from: from + label, to, isBracketed })
      }
    }
    forEachSlot(node, (children) => {
      const first = children[0]?.pos
      const isInside = isBracketed ||
        (first !== undefined && !live.has(node) && source[cursor.stringOffset(first.startOffset) - 1] === BRACKET_OPEN)
      for (const child of [...children].reverse()) pending.push({ node: child, isBracketed: isInside })
    }, SOURCE_ORDER, root.extensions)
  }
  return ranges.sort((a, b) => a.from - b.from)
}

/** Those of `places` that take a backslash as part of one of `texts`. Both go up. */
function placesInTexts(source: string, places: readonly number[], texts: readonly TextRange[]): number[] {
  let next = 0
  return places.filter((at) => {
    while ((texts[next]?.to ?? Infinity) <= at) next++
    const text = texts[next]
    return text !== undefined && at >= text.from && (text.isBracketed || source[at] !== BRACKET_CLOSE)
  })
}

/** The paragraphs of `source` that hold one of `starts`, which go up. A line of a block quote can be blank behind its `>`. */
function paragraphsAt(source: string, starts: readonly number[]): Range[] {
  const found: Range[] = []
  const ends = [...source.matchAll(/\n(?=[> \t]*\n)/gu)].map(({ index }) => index)
  let from = 0
  let next = 0
  for (const to of [...ends, source.length]) {
    if ((starts[next] ?? Infinity) < to) found.push({ from, to })
    while ((starts[next] ?? Infinity) < to) next++
    from = to
  }
  return found
}

/**
 * Where the openers in the texts of `read` take a backslash, in the paragraphs of `source` that hold one of `starts`.
 * The openers of what `read` holds stay, but for those of its `live` nodes.
 */
export function textMarks(
  source: string, read: DocumentNode, live: ReadonlySet<Node>, starts: readonly number[], cursor: ByteCursor): number[] {
  const marks = paragraphsAt(source, [...starts].sort((a, b) => a - b))
    .flatMap(({ from, to }) => openRanges(source, from, to)).flatMap((range) => bareMarks(source, range))
  return placesInTexts(source, marks, textRanges(source, read, live, cursor))
}
