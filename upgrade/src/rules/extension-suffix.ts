import { change, type Context, type Visit } from '../context.ts'

/** C2-I-094: 0.1 accepts a trailing hyphen or underscore in an extension name. */
function affected(visit: Visit): boolean {
  const { node } = visit
  return node.type === 'inline_extension' && typeof node.name === 'string'
    && (node.name.endsWith('-') || node.name.endsWith('_')) && node.pos !== undefined
}

function closeBracket(raw: string, after: number): number {
  let depth = 1
  for (let at = after; at < raw.length; at++) {
    if (raw[at] === '\\') { at++; continue }
    if (raw[at] === '[') depth++
    else if (raw[at] === ']' && --depth === 0) return at
  }
  return -1
}

function convert(raw: string, name: string, hasAttrs: boolean): string | null {
  const opener = `:${name}[`
  if (!raw.startsWith(opener)) return null
  const close = closeBracket(raw, opener.length)
  if (close < 0) return null
  const suffix = raw.slice(close + 1)
  if (hasAttrs && !suffix.startsWith('{') || !hasAttrs && suffix !== '') return null
  const attrs = suffix === '' ? `{.ext-${name}}` : `{.ext-${name}${suffix[1] === '}' ? '' : ' '}${suffix.slice(1)}`
  return `[${raw.slice(opener.length, close)}]${attrs}`
}

function converted(ctx: Context, visit: Visit, children: Map<Visit, Visit[]>): string | null {
  const { node } = visit
  const start = node.pos!.startOffset
  const end = node.pos!.endOffset
  let raw = ctx.src.slice(start, end)
  const nested = children.get(visit) ?? []
  for (let index = nested.length - 1; index >= 0; index--) {
    const child = nested[index]!
    const changed = converted(ctx, child, children)
    if (changed === null) return null
    raw = raw.slice(0, child.node.pos!.startOffset - start) + changed + raw.slice(child.node.pos!.endOffset - start)
  }
  return convert(raw, node.name as string, node.attrs !== undefined)
}

/** Rewrite outermost affected nodes; their replacements include affected descendants. */
export function extensionSuffixes(ctx: Context): void {
  const targets = ctx.visits.filter(affected)
  if (targets.length === 0) return
  const targetSet = new Set(targets)
  const children = new Map<Visit, Visit[]>()
  const roots: Visit[] = []
  for (const visit of targets) {
    let parent = visit.parent
    while (parent !== null && !targetSet.has(parent)) parent = parent.parent
    if (parent === null) roots.push(visit)
    else children.set(parent, [...(children.get(parent) ?? []), visit])
  }
  for (const visit of roots) {
    const output = converted(ctx, visit, children)
    if (output === null) continue
    change(ctx, 'U-446', visit.node.pos!.startOffset, visit.node.pos!.endOffset, output,
      'the old extension name is respelled as an attributed span')
  }
}
