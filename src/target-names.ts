/** The built-in export formats, shared by the direct exports and writer registry. */
export const EXPORT_TARGETS: readonly ['markdown', 'plain', 'ansi'] = Object.freeze(['markdown', 'plain', 'ansi'])
export type ExportTarget = typeof EXPORT_TARGETS[number]
