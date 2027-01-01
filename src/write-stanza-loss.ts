import { STANZA_FENCE } from './write-tables.ts'
import { childNodes, type DocumentNode, type LineBlockNode, type Node } from './ast.ts'
import { treesEqual } from './ast-json.ts'
import type { Frame } from './diagnostics.ts'
import { nodeAtPointer as nodeAt } from './annotation-text.ts'
import { joinBlankLines } from './write-code-span.ts'
import { parseWritten } from './write-readback.ts'
import type { ReadbackWriter } from './write-state.ts'

/** C2-A-069: a stanza line has its own inline children. C2-B-123 still recognizes fences. */
export function crossesLineBoundary(frame: Frame): boolean {
  const node = frame.node
  if (node.type !== 'code' && node.type !== 'math') return false
  const value = node.type === 'code' ? joinBlankLines(node.value) : node.value
  // C2-W-124: no fence in it gives back the math. A code span is compared with its lines.
  return value.includes('\n') && (node.type === 'math' || !STANZA_FENCE.test(value)) && standsInLine(frame)
}

/** Whether the node of `frame` is written in a line of a line block. */
export function standsInLine(frame: Frame): boolean {
  for (let at = frame; at.above !== null; at = at.above) {
    if (!/^(?:children|fallback|pairs|base|annotation)\//u.test(at.step)) return false
    if (at.above.node.type === 'line') return stanzaIsWritten(at.above)
  }
  return false
}

function stanzaIsWritten(line: Frame): boolean {
  for (let at = line.above; at !== null; at = at.above) {
    if (at.node.type === 'caption' || at.node.type === 'table_cell' || at.step.startsWith('longDescription/')) return false
  }
  return true
}

function matchDisplacedLines(path: string, block: LineBlockNode, actual: LineBlockNode,
  ancestors: ReadonlySet<string>, intact: Set<string>): void {
  let cursor = 0
  for (const [at, line] of block.children.entries()) {
    const key = `${path}/children/${at}`
    if (ancestors.has(key)) {
      cursor++
      continue
    }
    while (cursor < actual.children.length && !treesEqual(line, actual.children[cursor]!)) cursor++
    if (cursor === actual.children.length) break
    if (cursor > at) intact.add(key)
    cursor++
  }
}

/** Displaced lines still read back in order, even between two interrupted spans. */
export function survivingLines(document: DocumentNode, w: ReadbackWriter, source: string,
  ancestors: ReadonlySet<string>): (path: string | undefined) => boolean {
  const intact = new Set<string>()
  let parsed: DocumentNode | undefined
  for (const path of ancestors) {
    const block = nodeAt(document, path)
    if (block?.type !== 'line_block') continue
    parsed ??= parseWritten(w, source)
    const actual = nodeAt(parsed, path)
    if (actual?.type !== 'line_block' || actual.children.length <= block.children.length) continue
    matchDisplacedLines(path, block, actual, ancestors, intact)
  }
  return path => {
    if (intact.size === 0 || path === undefined) return false
    for (let part = path; part !== ''; part = part.slice(0, part.lastIndexOf('/'))) {
      if (intact.has(part)) return true
    }
    return false
  }
}

/** Plain ASCII words cannot open markup; their edges alone decide the shape of the probe's neighbors. */
export function shortenProbeText(document: DocumentNode): void {
  const pending: Node[] = [document]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'text' && node.value.length > 256 && /^[A-Za-z0-9 ]+$/u.test(node.value) &&
      Object.keys(node).every(key => ['type', 'value', 'pos'].includes(key))) {
      const text = node.value.trim()
      const from = node.value.indexOf(text)
      node.value = node.value.slice(0, from + 32) + node.value.slice(from + Math.max(32, text.length - 32))
    }
    if (node.type === 'include') continue
    for (const child of childNodes(node)) pending.push(child)
  }
}
