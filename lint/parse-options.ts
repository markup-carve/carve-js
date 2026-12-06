import type { ParseOptions } from '../src/options.ts'
import type { LintOptions } from './types.ts'

export function parseOptions(options: LintOptions): ParseOptions {
  return { ...(options.extensions === undefined ? {} : { extensions: options.extensions }),
    ...(options.headingIds === undefined ? {} : { headingIds: options.headingIds }) }
}

export function hasIncludeResolver(options: LintOptions): boolean {
  return options.includes !== undefined && options.includes !== null
}
