// Row one of C2-W-125 for a brace that stands as text: an unattached attribute block, or the label of a reference.
import type { Node } from './ast.ts'
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import type { AttributeText, Check } from './write-check-state.ts'
import { DASH_MARK, OPEN_BRACE } from './write-tables.ts'

const NAME_GOES_ON = /^[\p{L}\p{N}\p{M}_.\-]/u
const ESCAPED_BRACE = `\\${OPEN_BRACE}`

/** C2-I-035: the unattached attribute block whose text holds the missing node, so its brace took the node, or null. */
export function attributeTextAround(c: Check): AttributeText | null {
  const text = c.parsed[c.parsedAt]
  if (c.rescueRound || text?.type !== 'text') return null
  const read = c.attributeText?.text === text && c.attributeText.offset <= c.parsedOffset ? c.attributeText
    : { text, offset: 0, open: -1, end: -1, repaired: false, memo: emptyMemo() }
  c.attributeText = read
  // Only what stands behind the last read is new, so many missing nodes in one text stay linear.
  const brace = text.value.slice(read.offset, c.parsedOffset).lastIndexOf(OPEN_BRACE)
  if (brace >= 0 && read.offset + brace >= read.end) {
    read.open = read.offset + brace
    read.end = readAttributeBlock(text.value, read.open, text.value.length, read.memo, null)
    read.repaired = false
  }
  read.offset = c.parsedOffset
  return c.parsedOffset < read.end ? read : null
}

/** `es[i]` is a tag or mention whose name reads on through a smart dash, or that dash, so the text behind takes the backslash (row six). */
export function nameReadsOnPastDash(es: readonly Node[], i: number): boolean {
  const at = es[i]?.type === 'smart_punctuation' ? i - 1 : i
  const name = es[at]
  const dash = es[at + 1]
  const text = es[at + 2]
  return (name?.type === 'tag' || name?.type === 'mention') && dash?.type === 'smart_punctuation' &&
    dash.source.startsWith(DASH_MARK) && text?.type === 'text' && NAME_GOES_ON.test(text.value)
}

/** C2-W-075: the label is the key of the reference, so its brace takes a backslash only where the key holds one. */
export function keepsLabelBare(node: Node): boolean {
  return (node.type === 'link' || node.type === 'image') &&
    (node.refForm === 'collapsed' || node.refForm === 'shortcut') && !(node.key ?? '').includes(ESCAPED_BRACE)
}
