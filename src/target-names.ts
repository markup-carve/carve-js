/** The built-in export formats, shared by the direct exports and writer registry. */
export const EXPORT_TARGETS = Object.freeze(['markdown', 'plain', 'ansi'] as const)
export type ExportTarget = typeof EXPORT_TARGETS[number]
