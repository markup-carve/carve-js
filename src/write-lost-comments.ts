// C2-W-117: a line comment takes in what stands behind it on its line, in a row the texts behind it and the next cells.
import { buildSource } from './ast-blocks.ts'
import { type CommentNode, type DocumentNode, forEachSlot, isInlineParent, type Node } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { writesSlotOf } from './write-code-runs.ts'

/** What a write keeps of the value of a comment: no blanks at its ends, and no line end or NUL as it was. */
const keyOf = ({ form, value }: CommentNode): string => `${form} ${value.replaceAll(/[\s\0\uFFFD]+/gu, ' ').trim()}`

const NONE: ReadonlySet<string> = new Set()

interface FoundComment {
  node: CommentNode
  path: string
  /** Whether the loss of a block around it is reported. */
  isLost: boolean
}

interface Found {
  comments: FoundComment[]
  /** The texts behind a line comment in a cell, each with that comment. */
  texts: { path: string, comment: FoundComment }[]
}

/** Whether `node` ends the line of a comment in a cell, where a soft break is a space (C2-W-067). */
function endsLine(node: Node): boolean {
  return node.type === 'hard_break' || ('value' in node && typeof node.value === 'string' && node.value.includes('\n'))
}

/** The comments of `document` and the texts that one may take in. The loss of a block in `lost` stands for the comments in it. */
function commentsIn(document: DocumentNode, lost: ReadonlySet<string | undefined>): Found {
  const found: Found = { comments: [], texts: [] }
  let inCell = false
  /** The comment that takes in what stands behind it. */
  let taking: FoundComment | undefined
  const enter = (node: Node, path: string, isLost: boolean): void => {
    if (node.type === 'table_cell') [inCell, taking] = [true, undefined]
    else if (endsLine(node)) taking = undefined
    else if (node.type === 'comment') {
      const comment = { node, path, isLost }
      found.comments.push(comment)
      if (node.form === 'line') taking = inCell ? comment : undefined
    } else if (node.type === 'text' && node.value.trim() !== '' && taking !== undefined) found.texts.push({ path, comment: taking })
  }
  const visit = (node: Node, path: string, isAboveLost: boolean): void => {
    const isLost = isAboveLost || (lost.has(path) && path !== '' && !isInlineParent(node))
    enter(node, path, isLost)
    forEachSlot(node, (children, step, single) => {
      if (!writesSlotOf(node, step)) return
      children.forEach((child, at) => { visit(child, single ? `${path}/${step}` : `${path}/${step}/${at}`, isLost) })
    }, undefined, document.extensions)
    if (node.type === 'table_cell') [inCell, taking] = [false, undefined]
  }
  visit(document, '', false)
  return found
}

interface Write {
  output: { source: string, diagnostics: readonly Diagnostic[] }
  read?: DocumentNode | undefined
}

/** The comments and texts of `document` whose values a comment of the source takes in and that no report names. */
export function unreportedComments(document: DocumentNode, { output, read }: Write): Map<string, 'value'> {
  const own = new Set(output.diagnostics.map(({ path }) => path))
  if (own.size === 0) return new Map()
  const lost = new Set(output.diagnostics.flatMap(({ code, path }) => code === 'structure-unspellable' ? [path] : []))
  const { comments, texts } = commentsIn(document, lost)
  const isOpen = (path: string): boolean => !own.has(path) && !own.has(`${path}/value`)
  const places: string[] = []
  const grown = new Set(comments.filter(({ path }) => own.has(`${path}/value`)))
  const open = comments.filter(({ node, path, isLost }) => node.form === 'line' && !isLost && isOpen(path))
  if (open.length > 0) {
    const kept = new Set(commentsIn(read ?? buildSource(output.source, true).document, NONE).comments.map(({ node }) => keyOf(node)))
    for (const comment of open) {
      if (kept.has(keyOf(comment.node))) continue
      grown.add(comment)
      places.push(comment.path)
    }
  }
  for (const { path, comment } of texts) if (grown.has(comment) && isOpen(path)) places.push(path)
  return new Map(places.map((path) => [path, 'value']))
}
