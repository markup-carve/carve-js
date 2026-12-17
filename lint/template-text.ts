import { type ModelInline } from './data-model.ts'
import { type LintContext } from './types.ts'

const masks = new WeakMap<LintContext, Map<ModelInline, string>>()

/** Keep source offsets and entire glued runs intact while hiding template openings. */
export function templateText(run: ModelInline, context: LintContext): string {
  let index = masks.get(context)
  if (index === undefined) {
    index = new Map()
    masks.set(context, index)
    const groups = new Map<string, TemplateGroup>()
    for (const record of context.dataWalk?.inline ?? []) {
      if (record.type !== 'text_run' || !/\{(?:\{|[A-Za-z_][A-Za-z0-9_-]*\})/.test(record.text)) continue
      const path = paragraph(record, context)
      let group = groups.get(path)
      if (group === undefined) groups.set(path, group = new TemplateGroup())
      group.add(record)
    }
    for (const group of groups.values()) group.write(index)
  }
  return index.get(run) ?? run.text
}

function paragraph(record: ModelInline, context: LintContext): string {
  let path = record.path
  if (record.leaf !== 'paragraph') return path
  while (path !== '' && context.nodeTypes.get(path) !== 'paragraph') {
    path = path.slice(0, Math.max(0, path.lastIndexOf('/')))
  }
  return path || record.path
}

interface Slot { run: ModelInline, at: number }

class TemplateGroup {
  private count = 0
  private readonly slots: Slot[] = []
  private readonly masked = new Map<ModelInline, string[]>()

  add(run: ModelInline): void {
    const text = run.text
    const opens: number[] = []
    const regions: { from: number, to: number }[] = []
    for (const match of text.matchAll(/\\[\s\S]|\{\{|\}\}/g)) {
      if (match[0] === '{{') opens.push(match.index)
      if (match[0] !== '}}') continue
      const from = opens.pop()
      if (from === undefined) continue
      while ((regions.at(-1)?.from ?? -1) > from) regions.pop()
      regions.push({ from, to: match.index + 2 })
    }
    for (const { from, to } of regions) this.mask(run, from, to)
    if (run.leaf === 'paragraph') this.collect(run, text)
  }

  private collect(run: ModelInline, text: string): void {
    for (const match of text.matchAll(/\\[\s\S]|\{[A-Za-z_][A-Za-z0-9_-]*\}/g)) {
      const at = match.index
      if (match[0][0] !== '{' || this.masked.get(run)?.[at] === ' ') continue
      this.count++
      if (text[at - 1] !== '}' && text[at + match[0].length] !== '{') this.slots.push({ run, at })
    }
  }

  private mask(run: ModelInline, from: number, to: number): void {
    let chars = this.masked.get(run)
    if (chars === undefined) this.masked.set(run, chars = run.text.split(''))
    for (let at = from; at < to; at++) if (chars[at] === '{') chars[at] = ' '
  }

  write(index: Map<ModelInline, string>): void {
    if (this.count > 1) for (const { run, at } of this.slots) this.mask(run, at, at + 1)
    for (const [run, chars] of this.masked) index.set(run, chars.join(''))
  }
}

/** A text run record: the text and soft breaks that stand next to each other among the children of one inline parent. */
export class TextRunRecord implements ModelInline {
  readonly type = 'text_run'
  readonly node = undefined
  readonly path: string
  readonly start: number
  end: number
  readonly leaf: string
  readonly parent: string
  next: number
  private readonly context: LintContext

  constructor(path: string, start: number, end: number, next: number, leaf: string, parent: string, context: LintContext) {
    this.path = path
    this.start = start
    this.end = end
    this.next = next
    this.leaf = leaf
    this.parent = parent
    this.context = context
  }

  get text(): string { return this.context.source.slice(this.start, this.end) }
  get template_text(): string { return templateText(this, this.context) }
  get has_attrs(): boolean { return false }
}
