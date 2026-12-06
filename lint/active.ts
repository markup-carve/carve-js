import { CATALOG, type RuleId } from './catalog.ts'
import { type LintOptions } from './types.ts'

/** C2-T-031, C2-W-156: whether a rule runs under `options`: its setting there, or its catalog default. */
export function active(id: RuleId, options: LintOptions): boolean {
  if ('status' in CATALOG[id] && CATALOG[id].status === 'void') return false
  if (id.startsWith('platform-')) return options.platforms?.includes('github') === true && options.rules?.[id] !== 'off'
  const setting = options.rules?.[id] ?? CATALOG[id].default
  if (setting === 'upgrade') return options.upgrade === true
  return setting === 'on'
}
