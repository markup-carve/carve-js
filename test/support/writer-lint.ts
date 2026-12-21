import { lint, parse, treesEqual } from '../../src/index.ts'
import { forEachSlot, type Node } from '../../src/ast.ts'
import { groupEnd } from '../../src/write-group-shape.ts'
import { createWriter } from '../../src/write-state.ts'

// C2-W-146: the reported text openers and the length of the run each one escapes (carve#8355).
const PAIR_RULES = new Map([
  ['deprecated-bare-underline', 1], ['deprecated-bare-strike', 1], ['deprecated-bare-highlight', 1],
  ['markdown-strikethrough-double-tilde', 2], ['markdown-strong-double-star', 2], ['unattached-caption', 1],
  ['bare-html-tag', 1], ['unclosed-inline-emphasis', 1], ['emphasis-marker-before-attributes', 1],
  ['block-marker-as-text', 1], ['table-shaped-paragraph', 1],
])
const PAIR_RULES_ON = { rules: Object.fromEntries([...PAIR_RULES.keys()].map((id) => [id, 'on' as const])) }

/** A positioned text mark in the group. A title, URL or formed closer cannot request an escape. */
function containsText(node: Node, byte: number): boolean {
  if (node.pos && (node.pos.startOffset > byte || node.pos.endOffset <= byte)) return false
  if (node.type === 'text') return node.pos !== undefined
  // C2-W-075: this text spells the reference key itself.
  if ((node.type === 'link' || node.type === 'image') && (node.refForm === 'collapsed' || node.refForm === 'shortcut')) return false
  let found = false
  forEachSlot(node, children => { found ||= children.some(child => containsText(child, byte)) })
  return found
}

// C2-W-108 ignores suppression. Keep the same byte positions and leave
// ordinary prose containing the control prefix untouched.
function withoutControls(form: string, tree: Node, offsets: ReadonlyMap<number, number>): string {
  if (!form.includes('%% carve-lint-')) return form
  const starts = new Set<number>()
  function visit(node: Node): void {
    if (node.type === 'comment' && node.form === 'line' && node.pos &&
      /^carve-lint-(?:disable(?:-next-line|-line)?|enable)(?:[ ,]|$)/.test(node.value)) {
      const start = offsets.get(node.pos.startOffset)
      const end = offsets.get(node.pos.endOffset)
      if (start === undefined || end === undefined) return
      const marker = form.slice(start, end).indexOf('%% carve-lint-')
      if (marker >= 0) starts.add(start + marker)
    } else forEachSlot(node, children => children.forEach(visit))
  }
  visit(tree)
  return form.replaceAll('%% carve-lint-', (match, at: number) => starts.has(at) ? '%% carve-hint-' : match)
}

function requests(form: string, offsets: ReadonlyMap<number, number>): Map<number, number> {
  const found = new Map<number, number>()
  for (const entry of lint(form, PAIR_RULES_ON)) {
    const run = PAIR_RULES.get(entry.code)
    if (run === undefined || entry.range === undefined) continue
    const start = offsets.get(entry.range.startOffset)
    if (start === undefined) continue
    for (let at = start; at < start + run; at++) found.set(at, entry.range.startOffset)
  }
  return found
}

/** Independently try the requested backslashes in each block group (C2-W-146). */
export function lintSeeds(form: string, toBare: readonly number[], seeds: readonly number[], offsets: Map<number, number>): number[] {
  const tree = parse(form)
  const requested = requests(withoutControls(form, tree, offsets), offsets)
  if (requested.size === 0) return []
  const writer = createWriter(null, false)
  const found = new Set<number>()
  for (let from = 0; from < tree.children.length;) {
    const end = groupEnd(writer, tree.children, from)
    const group = tree.children.slice(from, end)
    from = end
    const marks = [...requested].filter(([, byte]) => group.some(node => containsText(node, byte)))
      .map(([at]) => at).sort((a, b) => b - a)
    if (marks.length === 0) continue
    let trial = form
    for (const at of marks) trial = trial.slice(0, at) + '\\' + trial.slice(at)
    if (!treesEqual(parse(trial), tree)) continue
    for (const at of marks) {
      const bare = toBare[at]
      if (bare !== undefined && !seeds.includes(bare)) found.add(bare)
    }
  }
  return [...found]
}

/** C2-W-075 keeps the recorded spelling after trailing line whitespace is removed. */
export function hasRawReference(original: string, spelling: string): boolean {
  if (original.includes(spelling)) return true
  return spelling.includes('\n') && original.split(/\r?\n/).map(line => line.replace(/[ \t]+$/, '')).join('\n').includes(spelling)
}
