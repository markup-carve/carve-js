import { childNodes, type DocumentNode, type Node } from './ast.ts'
import { treesEqual } from './ast-json.ts'
import type { Frame } from './diagnostics.ts'
import { nodeAt } from './write.ts'
import { parseWritten } from './write-readback.ts'
import type { ReadbackWriter } from './write-state.ts'

/** C2-A-069: a stanza line has its own inline children. C2-B-123 still recognizes fences. */
export function crossesLineBoundary(frame: Frame): boolean {
  const node = frame.node
  if (node.type !== 'code' || !node.value.includes('\n')) return false
  if (/\n[ \t]*(?:%{3,}|:{3,}[ \t]*\r?\n)/u.test(node.value)) return false
  for (let at = frame; at.above !== null; at = at.above) {
    if (!at.step.startsWith('children/') && !at.step.startsWith('fallback/')) return false
    if (at.above.node.type === 'line') return true
  }
  return false
}

/** A broken span displaces later lines. Only discard losses for a matching readback suffix. */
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
    let end = actual.children.length
    for (let at = block.children.length - 1; at >= 0; at--) {
      if (!treesEqual(block.children[at]!, actual.children[--end]!)) break
      intact.add(`${path}/children/${at}`)
    }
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
      node.value = node.value.slice(0, 32) + node.value.slice(-32)
    }
    if (node.type === 'include') continue
    for (const child of childNodes(node)) pending.push(child)
  }
}
