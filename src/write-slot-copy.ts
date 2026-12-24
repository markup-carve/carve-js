// Writer copies of caller-supplied nodes. Values outside the declared AST slots are opaque.
import type { Fields } from './ast-validate-values.ts'
import { RULES, ruleFields } from './ast-validate-schema.ts'
import { type CaptionNode, type DocumentNode, forEachSlot, isRecord, type Node, pointerToken } from './ast.ts'
import { CAPTION_MARK } from './write-tables.ts'

/** Copy only AST slots. Opaque data and attributes keep their original values and getters. */
export function copySlotTree(root: DocumentNode, copyText?: boolean): DocumentNode
export function copySlotTree(root: Node, copyText?: boolean): Node
export function copySlotTree(root: Node, copyText = true): Node {
  const extensions = root.type === 'document' ? root.extensions : undefined
  const copied = new WeakMap<object, SlotContainer>()
  function visit(node: CaptionNode): CaptionNode
  function visit(node: Node): Node
  function visit(node: Node): Node {
    // Other writer rules, such as hyphen runs, rely on shared text retaining its identity.
    if (!copyText && node.type === 'text' && !positionSensitive(node.value) && node.metadata === undefined &&
      !Object.isFrozen(node)) return node
    const copy = { ...node }
    const rule = RULES.get(node.type)
    if (rule !== undefined && isRecord(node)) {
      for (const key of ['type', ...ruleFields(rule, node.type)]) {
        if (!Object.hasOwn(copy, key) && node[key] !== undefined) {
          Object.defineProperty(copy, key, { value: node[key], configurable: true, enumerable: true, writable: true })
        }
      }
    }
    forEachSlot(node, (children, step, single) => {
      const path = step.split('/').map(pointerToken)
      const key = path.pop()
      if (key === undefined) return
      if (!isRecord(copy)) return
      let parent: SlotContainer = copy
      for (const part of path) parent = slotContainer(parent, part, copied)
      if (single) {
        const caption = children[0]
        if (key !== 'caption' || caption?.type !== 'caption') throw new TypeError('Expected a caption slot')
        replaceSlot(parent, { single, key, value: visit(caption) })
      } else {
        replaceSlot(parent, { single, key, value: children.map(visit) })
      }
    }, undefined, extensions)
    return copy
  }
  return visit(root)
}

type SlotContainer = Fields | Fields[]

type SlotReplacement =
  | { single: true, key: 'caption', value: CaptionNode }
  | { single: false, key: string, value: Node[] }

function replaceSlot(parent: SlotContainer, slot: SlotReplacement): void {
  Object.defineProperty(parent, slot.key, { value: slot.value, writable: true, enumerable: true, configurable: true })
}

/** Materialize metadata getters with their original receiver, including private class state. */
function copySlotRecord(record: Fields): Fields {
  const copy = { ...record }
  for (const key of ['value', 'kind', 'bibliography', 'fields', 'headers', 'footers', 'placement', 'label']) {
    if (!Object.hasOwn(copy, key) && record[key] !== undefined) copy[key] = record[key]
  }
  return copy
}

/** A nested slot can share a container with another slot, for example a ruby pair. */
function slotContainer(parent: SlotContainer, key: string, copied: WeakMap<object, SlotContainer>): SlotContainer {
  const child = Array.isArray(parent) ? parent[Number(key)] : parent[key]
  let copy: SlotContainer
  if (isRecord(child)) {
    const saved = copied.get(child)
    if (saved !== undefined) return saved
    copy = copySlotRecord(child)
  } else if (Array.isArray(child)) {
    const saved = copied.get(child)
    if (saved !== undefined) return saved
    if (!child.every(isRecord)) throw new TypeError('Expected AST slot records')
    copy = child.slice()
  } else {
    throw new TypeError('Expected an AST slot container')
  }
  copied.set(copy, copy)
  Object.defineProperty(parent, key, { value: copy, writable: true, enumerable: true, configurable: true })
  return copy
}

/** Whether the source of a text can depend on its place: an opener, or a blank that a line end behind it drops (C2-W-151). */
export function positionSensitive(value: string): boolean {
  return value.startsWith(CAPTION_MARK) || /[<*/_~={:|]|[ \t](?:\r?\n|$)/.test(value)
}
