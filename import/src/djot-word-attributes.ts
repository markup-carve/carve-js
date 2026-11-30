import type { Pos } from '@djot/djot'

/** carve#2848: an attribute on a word includes escaped characters before djot.js split it into strings. */
export function repairDjotWordAttributes(roots: unknown[], input: string): void {
  const pending = roots.slice()
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    const children: unknown = Reflect.get(node, 'children')
    if (!Array.isArray(children)) continue
    repairWordChildren(children as Record<string, unknown>[], input)
    for (let index = children.length - 1; index >= 0; index--) {
      const child: unknown = children[index]
      if (child !== null && typeof child === 'object' && 'children' in child) pending.push(child)
    }
  }
}

function repairWordChildren(children: Record<string, unknown>[], input: string): void {
  let write = 0
  for (let read = 0; read < children.length; read++) {
    const current = children[read]!
    if (current.tag === 'str' && typeof current.text === 'string' && current.attributes !== undefined) {
      const restored = takeWordPrefix(children, write, current.text, input)
      if (restored.word !== current.text) {
        current.tag = 'span'
        current.children = [{ tag: 'str', text: restored.word }]
        const pos = current.pos as Pos | undefined
        if (pos !== undefined && restored.start !== undefined) current.pos = { ...pos, start: restored.start }
        Reflect.deleteProperty(current, 'text')
        write = restored.write
      }
    }
    children[write++] = current
  }
  children.length = write
}

function takeWordPrefix(children: Record<string, unknown>[], write: number, text: string, input: string):
  { word: string, write: number, start?: Pos['start'] } {
  let word = text
  let start: Pos['start'] | undefined
  while (write > 0) {
    const previous = children[write - 1]
    if (previous?.tag !== 'str' || previous.attributes !== undefined || typeof previous.text !== 'string') break
    const suffix = /\S+$/u.exec(previous.text)?.[0]
    if (suffix === undefined) break
    const pos = previous.pos as Pos | undefined
    if (pos !== undefined) {
      let col = pos.end.col - suffix.length + 1
      let offset = pos.end.offset - suffix.length + 1
      if (input[offset - 1] === '\\') { col--; offset-- }
      start = { ...pos.end, col, offset }
    }
    word = suffix + word
    previous.text = previous.text.slice(0, -suffix.length)
    if (previous.text !== '') break
    write--
  }
  return { word, write, ...(start === undefined ? {} : { start }) }
}
