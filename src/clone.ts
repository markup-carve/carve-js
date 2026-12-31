// Copies of plain tree data. Free of the core, so an extension entry can import it.

const NOT_PLAIN = Symbol('not plain')

function clonePlain(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return typeof value === 'function' || typeof value === 'symbol' ? NOT_PLAIN : value
  if (Array.isArray(value)) return Object.getPrototypeOf(value) === Array.prototype ? cloneArray(value) : NOT_PLAIN
  return Object.getPrototypeOf(value) === Object.prototype ? cloneObject(value as Record<string, unknown>) : NOT_PLAIN
}

function cloneArray(value: readonly unknown[]): unknown {
  const copy: unknown[] = new Array<unknown>(value.length)
  for (let at = 0; at < value.length; at++) {
    if (!(at in value)) return NOT_PLAIN
    const item = clonePlain(value[at])
    if (item === NOT_PLAIN) return NOT_PLAIN
    copy[at] = item
  }
  return copy
}

function cloneObject(value: Record<string, unknown>): unknown {
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    // An assignment to `__proto__` sets the prototype instead of copying the key.
    if (key === '__proto__') return NOT_PLAIN
    const item = clonePlain(value[key])
    if (item === NOT_PLAIN) return NOT_PLAIN
    copy[key] = item
  }
  return copy
}

/** A copy of an object with its fields as they are, or null for one that is no plain object or array. */
function shallow(value: object): object | null {
  if (Array.isArray(value)) return [...value as unknown[]]
  // Entries keep an own `__proto__` key of an opaque payload.
  return Object.getPrototypeOf(value) === Object.prototype ? Object.fromEntries(Object.entries(value)) : null
}

/** A copy without recursion of a tree that `structuredClone` has no stack for, which holds no cycle. */
function cloneDeep<T>(root: T): T {
  const holder = { root }
  const pending: object[] = [holder]
  for (let copy = pending.pop(); copy !== undefined; copy = pending.pop()) {
    for (const [key, field] of Object.entries(copy) as [string, unknown][]) {
      if (typeof field !== 'object' || field === null) continue
      const plain = shallow(field)
      Object.defineProperty(copy, key, { value: plain ?? structuredClone(field), writable: true, enumerable: true, configurable: true })
      if (plain !== null) pending.push(plain)
    }
  }
  return holder.root
}

/**
 * A copy of a tree of plain objects, arrays and primitives, at a fraction of the cost of `structuredClone`. A tree
 * has no shared nodes, so a value that stands twice is copied twice. Anything else, or a nesting too deep to recurse,
 * goes to `structuredClone`, and a nesting too deep for that to a copy without recursion.
 */
export function cloneTree<T>(value: T): T {
  try {
    const copy = clonePlain(value)
    if (copy !== NOT_PLAIN) return copy as T
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
  return cloneShared(value)
}

/** A copy in which a value that stands twice stays one value, unless the nesting is too deep for `structuredClone`. */
export function cloneShared<T>(value: T): T {
  try {
    return structuredClone(value)
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
  // The native copy ends a cycle, so what is left is a tree too deep for it.
  return cloneDeep(value)
}
