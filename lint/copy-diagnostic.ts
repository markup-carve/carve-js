import type { Diagnostic } from '../src/diagnostics.ts'

export function copyDiagnostic(entry: Diagnostic): Diagnostic {
  return { ...entry,
    ...(entry.range === undefined ? {} : { range: { ...entry.range } }),
    ...(entry.includedBy === undefined ? {} : { includedBy: entry.includedBy.map((part) => ({ ...part, range: { ...part.range } })) }) }
}
