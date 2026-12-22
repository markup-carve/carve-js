/** Records every object below `root`, and returns a function that puts their fields back in place. */
export function snapshot(root: object): () => void {
  const saved = new Map<object, PropertyDescriptorMap>()
  const pending = [root]
  for (let item = pending.pop(); item; item = pending.pop()) {
    if (saved.has(item)) continue
    const fields = Object.getOwnPropertyDescriptors(item)
    saved.set(item, fields)
    for (const { value } of Object.values<PropertyDescriptor>(fields)) if (isObject(value)) pending.push(value)
  }
  return () => {
    for (const [item, fields] of saved) if (!Object.isFrozen(item)) putBack(item, fields)
  }
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function putBack(item: object, fields: PropertyDescriptorMap): void {
  for (const key of Object.keys(item)) if (!Object.hasOwn(fields, key)) Reflect.deleteProperty(item, key)
  for (const [key, field] of Object.entries(fields)) {
    if (Reflect.get(item, key) !== field.value) Reflect.defineProperty(item, key, field)
  }
}
