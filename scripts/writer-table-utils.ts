// Common lookups and escaping for generated writer predicates.
export function named<T extends { name: string }>(rows: readonly T[], name: string): T {
  const found = rows.find(row => row.name === name)
  if (!found) throw new Error(`Missing parser row ${name}`)
  return found
}

// Escape both standalone punctuation and punctuation inside a regular expression class.
export function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replaceAll('-', '\\x2d')
}

export function constants(values: Record<string, string | number>): string[] {
  return Object.entries(values).map(([name, value]) => `export const ${name} = ${JSON.stringify(value)}`)
}
