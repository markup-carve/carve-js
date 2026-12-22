// Mark only the generated values in a complete diff view. Text, raw HTML and
// authored attributes can spell exactly the same bytes (C2-H-016, C2-X-048).
import type { Settings } from './options.ts'
import { outputKey } from './html-placement.ts'

const comparing = new WeakSet<Settings>()
let key: string | undefined

export function captureValues<T>(settings: Settings, write: () => T): T {
  key ??= outputKey()
  comparing.add(settings)
  try { return write() } finally { comparing.delete(settings) }
}

export function generatedValue(settings: Settings, value: string): string {
  return comparing.has(settings) ? key + 'v' + value : value
}

export function comparableValues(html: string): string {
  return key && html.includes(key) ? html.replace(new RegExp(key + 'v[0-9]+', 'g'), '') : html
}

export function displayValues(html: string): string {
  return key && html.includes(key) ? html.replaceAll(key + 'v', '') : html
}
