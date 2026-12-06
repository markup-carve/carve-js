import { EditMap } from 'micromark-util-edit-map'
import type { Event } from 'micromark-util-types'

const SPLICE_LIMIT = 10_000

/** Use the linear-time EditMap fast path only during a synchronous Markdown import. */
export function withScopedEditMap<T>(run: () => T): T {
  const prototype = EditMap.prototype
  const consume = prototype.consume
  prototype.consume = function (this: EditMap, events: Event[]) {
    const map = this.map.sort((a, b) => a[0] - b[0])
    let moved = 0
    for (const [index, [at, remove, add]] of map.entries()) {
      const next = map[index + 1]
      moved += events.length - at + add.length
      if (moved > events.length || add.length > SPLICE_LIMIT || (next !== undefined && at + remove > next[0])) {
        consume.call(this, events)
        return
      }
    }
    for (let index = map.length - 1; index >= 0; index--) {
      const [at, remove, add] = map[index]!
      events.splice(at, remove, ...add)
    }
    map.length = 0
    this.index.clear()
  }
  try { return run() } finally { prototype.consume = consume }
}
