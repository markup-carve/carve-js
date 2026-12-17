import { emptyMemo, readAttributeBlock } from '../src/attributes.ts'
import type { ModelInline } from './data-model.ts'
import type { LintContext } from './types.ts'

const masks = new WeakMap<LintContext, Map<ModelInline, string>>()

/** Keep source offsets and entire glued runs intact while hiding template openings. */
function templateText(run: ModelInline, context: LintContext): string {
  let index = masks.get(context)
  if (index === undefined) {
    index = new Map()
    masks.set(context, index)
    const groups = new Map<string, TemplateGroup>()
    const candidates = context.source.includes('{{') ? /[{}]/ : /\{[A-Za-z_][A-Za-z0-9_-]*\}/
    for (const record of context.dataWalk?.inline ?? []) {
      if (record.type !== 'text_run' || !candidates.test(record.text)) continue
      const path = leafPath(record, context)
      let group = groups.get(path)
      if (group === undefined) groups.set(path, group = new TemplateGroup())
      group.add(record)
    }
    for (const group of groups.values()) group.write(index)
  }
  return index.get(run) ?? run.text
}

function leafPath(record: ModelInline, context: LintContext): string {
  let path = record.path
  while (path !== '' && context.nodeTypes.get(path) !== record.leaf) {
    path = path.slice(0, Math.max(0, path.lastIndexOf('/')))
  }
  return path || record.path
}

interface Slot { run: ModelInline, at: number, bare: boolean, glued: boolean }

class TemplateGroup {
  private readonly slots: Slot[] = []
  private readonly opens: number[] = []
  private readonly masked = new Map<ModelInline, string[]>()

  add(run: ModelInline): void {
    const text = run.text
    const memo = emptyMemo()
    const identifier = /\{[A-Za-z_][A-Za-z0-9_-]*\}/y
    let last = -1
    for (let at = 0; at < text.length; at++) {
      if (text[at] === '\\') { at++; continue }
      if (text.startsWith('{{', at)) {
        this.opens.push(this.slots.length)
        this.slots.push({ run, at, bare: false, glued: false })
        this.slots.push({ run, at: at + 1, bare: false, glued: false })
        at++
      } else if (text.startsWith('}}', at)) {
        this.close()
        at++
      } else if (text[at] === '{') {
        identifier.lastIndex = at
        const slot = identifier.test(text)
        const end = slot ? identifier.lastIndex : readAttributeBlock(text, at, text.length, memo, null)
        if (end <= at) continue
        this.addSlot(run, at, last === at, slot)
        last = end
        at = end - 1
      }
    }
  }

  private addSlot(run: ModelInline, at: number, glued: boolean, slot: boolean): void {
    const previous = this.slots.at(-1)
    if (glued && previous) previous.glued = true
    const bare = run.leaf === 'paragraph' && slot
    this.slots.push({ run, at, bare, glued })
  }

  private close(): void {
    const from = this.opens.pop()
    if (from === undefined) return
    for (const slot of this.slots.splice(from)) this.mask(slot)
  }

  private mask({ run, at }: Slot): void {
    let chars = this.masked.get(run)
    if (chars === undefined) this.masked.set(run, chars = run.text.split(''))
    chars[at] = ' '
  }

  write(index: Map<ModelInline, string>): void {
    const bare = this.slots.filter(slot => slot.bare)
    if (bare.length > 1) for (const slot of bare) if (!slot.glued) this.mask(slot)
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
