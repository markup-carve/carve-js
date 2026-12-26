// renderDiff: a resolved tree in the form its profile writes it (C2-H-219, C2-H-165), so nodes that the profile writes
// as text are compared as that text.
import { append } from './append.ts'
import { type ResolvedTree, profileTexts, withRenderText } from './api.ts'
import { forEachSlot, type Inline, isBreak, type LinkNode, type Node } from './ast.ts'
import { isSkippedBreak, onlyComments } from './comment-lines.ts'
import type { Findings } from './diagnostics.ts'
import { align, type Matcher, type Step } from './diff-align.ts'
import type { Settings } from './options.ts'
import { admitsInline, applyProfile, degradedParts, inlinesText, liveResolution, type ProfileRun, writesAsRefusedText } from './profile.ts'
import { fragment } from './render-diff-place.ts'
import { PROFILES } from './render-tables.ts'
import { renderDestination } from './resolve-extension.ts'
import { SNIPPET_CARRIERS } from './snippet-marks.ts'

interface ProfiledView {
  /** What the fragments of the changed tree read beside its nodes. */
  view: Partial<Pick<ResolvedTree, 'resolution' | 'taskLabels' | 'profiled'>>
  /** Puts every list back as it was. */
  restore: () => void
}

/** A node whose slots the walk reads; `inline` and `link` say whether it stands in inline content and in a link. */
interface Visit { node: Node, inline: boolean, link: boolean }

class InlineView {
  private readonly tree: ResolvedTree
  private readonly carriers: boolean
  private readonly text: (nodes: readonly Inline[]) => string
  /** Whether the profile leaves comments out, so they are no change of what it writes. */
  private readonly dropsComments: boolean
  /** The nodes that text stands for now. */
  private readonly lost: Inline[]
  private readonly goneTargets: ReadonlySet<string>
  private readonly seen = new Set<readonly Node[]>()
  private readonly undo: { list: Node[], before: Node[] }[] = []

  constructor(tree: ResolvedTree, carriers: boolean, text: (nodes: readonly Inline[]) => string,
    lost: Inline[], goneTargets: ReadonlySet<string>) {
    this.tree = tree
    this.carriers = carriers
    this.text = text
    this.lost = lost
    this.goneTargets = goneTargets
    this.dropsComments = !admitsInline(tree.settings, 'comment')
  }

  rewrite(): void {
    const { document } = this.tree
    const pending: Visit[] = [{ node: document, inline: false, link: false }]
    for (let visit = pending.pop(); visit !== undefined; visit = pending.pop()) {
      const { node, inline } = visit
      const link = visit.link || (node.type === 'link' && !this.isUnresolved(node))
      const holdsInline = inline || node.type === 'paragraph'
      forEachSlot(node, (nodes, _step, single) => {
        if (this.seen.has(nodes)) return
        this.seen.add(nodes)
        if (!single) this.rewriteList(nodes as Node[], { node, inline, link })
        for (const child of nodes) pending.push({ node: child, inline: holdsInline, link })
      }, undefined, document.extensions)
    }
  }

  restore(): void {
    for (const { list, before } of this.undo.reverse()) fill(list, before)
  }

  private rewriteList(list: Node[], { node, inline, link }: Visit): void {
    let out = list
    if (!link) out = out.flatMap((child) => this.refused(child))
    if (this.dropsComments && (inline || node.type === 'paragraph')) out = withoutComments(out, inline)
    if (out.length === list.length && out.every((child, at) => child === list[at])) return
    this.undo.push({ list, before: [...list] })
    fill(list, out)
  }

  /** C2-H-081: an unresolved reference writes its text outside any link. */
  private isUnresolved(node: LinkNode): boolean {
    if (node.key === undefined) return false
    const { href } = renderDestination(node)
    return href === undefined || this.goneTargets.has(href)
  }

  /** C2-H-163: a refused link is the text of its children. One that carries a snippet use keeps the span of its carriers. */
  private refused(node: Node): Node[] {
    if ((node.type !== 'link' && node.type !== 'autolink') || !writesAsRefusedText(this.tree.settings, node)) return [node]
    this.lost.push(node)
    const text = node.type === 'link' ? this.text(node.children) : node.text ?? node.href
    const texts: Inline[] = text === '' ? [] : [{ type: 'text', value: text }]
    const carrier = this.carriers ? SNIPPET_CARRIERS.get(node) : undefined
    if (carrier === undefined) return texts
    if (node.type !== 'link') return [node]
    const link: LinkNode = { ...node, children: texts }
    SNIPPET_CARRIERS.set(link, carrier)
    return [link]
  }
}

function fill(list: Node[], nodes: readonly Node[]): void {
  list.length = 0
  for (const node of nodes) list.push(node)
}

/** C2-H-019, C2-H-069: the nodes of `list` that are written. A paragraph of comments alone stays, as it writes nothing. */
function withoutComments(list: Node[], nested: boolean): Node[] {
  if (!list.some((node) => node.type === 'comment') || (!nested && onlyComments(list))) return list
  return list.filter((node, at) => node.type !== 'comment' &&
    (!isBreak(node) || !isSkippedBreak(list, at, nested)))
}

function hasJoints(list: readonly Inline[]): boolean {
  return list.some((node, at) => node.type === 'text' && list[at + 1]?.type === 'text')
}

function joinedTexts(list: readonly Inline[]): readonly Inline[] {
  if (!hasJoints(list)) return list
  const out: Inline[] = []
  let parts: string[] = []
  for (const [at, node] of list.entries()) {
    if (node.type !== 'text') { out.push(node); continue }
    parts.push(node.value)
    if (list[at + 1]?.type === 'text') continue
    out.push(parts.length === 1 ? node : { type: 'text', value: parts.join('') })
    parts = []
  }
  return out
}

/**
 * Aligns inline nodes (C2-H-221). Under a profile adjacent texts read as one, so what the profile left out of them is no
 * change: lists with the same text are the same, and between two anchors the texts are joined before they pair.
 */
export function inlineSteps(old: readonly Inline[], next: readonly Inline[], matcher: Matcher<Node>,
  settings: Settings): Step<Inline>[] {
  const steps = align<Inline>(old, next, matcher)
  if (settings.profile === 'full' || steps.every((step) => step.kind === 'same')) return steps
  if (!hasJoints(old) && !hasJoints(next)) return steps
  const joined = align(joinedTexts(old), joinedTexts(next), matcher)
  if (joined.every((step) => step.kind === 'same')) return joined
  const out: Step<Inline>[] = []
  let gap: Step<Inline>[] = []
  const closeGap = (): void => {
    const removed = gap.flatMap((step) => step.old ?? [])
    const added = gap.flatMap((step) => step.next ?? [])
    append(out, hasJoints(removed) || hasJoints(added) ? align(joinedTexts(removed), joinedTexts(added), matcher) : gap)
    gap = []
  }
  for (const step of steps) {
    if (step.kind !== 'same') { gap.push(step); continue }
    closeGap()
    out.push(step)
  }
  closeGap()
  return out
}

/** `tree` as its render writes it under the profile, in place; `carriers` says whether the change view writes them. */
export function profiledView(tree: ResolvedTree, carriers: boolean): ProfiledView {
  const { document, settings } = tree
  const rule = PROFILES.get(settings.profile)
  if (rule === undefined || settings.profile === 'full') return { view: {}, restore: () => undefined }
  return withRenderText(settings, () => {
    const { xrefTexts, charge } = profileTexts(tree)
    const lost: Inline[] = []
    const run: ProfileRun = applyProfile(document, settings.profile, rule, xrefTexts, settings, {
      charge, degradeInline: (node) => {
        lost.push(node)
        return node.type === 'critic_comment' ? [{ type: 'comment', form: 'braced', value: node.value }] : degradedParts(node)
      },
    })
    const losses: Findings = { entries: [], nodes: [] }
    const text = (nodes: readonly Inline[]): string => inlinesText(nodes, xrefTexts, settings.smartTypography,
      (node, label) => charge(losses)(node, label, true))
    const inlines = new InlineView(tree, carriers, text, lost, run.goneTargets)
    inlines.rewrite()
    const restore = (): void => { inlines.restore(); run.restore() }
    if (settings.strictLosses) {
      // C2-H-130: the fragments no longer hold these nodes, so each is written once for its loss.
      restore()
      for (const node of lost) fragment(tree, { type: 'paragraph', children: [node] }, undefined)
      return profiledView({ ...tree, settings: { ...settings, strictLosses: false } }, carriers)
    }
    return {
      view: { profiled: true, taskLabels: run.taskLabels, resolution: liveResolution(tree.resolution, run.gone, run.goneTargets) },
      restore,
    }
  })
}
