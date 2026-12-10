/**
 * The Node-only part of the API (`@markup-carve/carve/node`), kept off the root entry so browser builds never see
 * Node built-ins.
 */
import { realpathSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { type FileResolverOptions, fileResolver } from '../cli/include-fs.ts'
import { type IncludeResolver } from '../src/include-settings.ts'
import { INCLUDE_BYTES } from '../src/include-tables.ts'
import { CarveOptionError } from '../src/options.ts'
import { checkOptions } from './check.ts'

export { type FileResolverOptions } from '../cli/include-fs.ts'

/**
 * The include resolver of the command line (C2-N-012 to C2-N-014): it reads files below `root` and refuses a path
 * that leads out of it with `outside-root`. A root that is not an absolute path, an empty or blank one included, is
 * refused with `CarveOptionError`. `maxFileBytes` makes a larger file `unreadable`; `allowAbsolute: false` refuses an
 * absolute path with `outside-root`.
 */
export function fileSystemResolver(root: string, options?: FileResolverOptions): IncludeResolver {
  checkOptions(options, { maxFileBytes: 'count', allowAbsolute: 'boolean' })
  if (typeof root !== 'string' || !isAbsolute(root)) throw new CarveOptionError('root', 'not an absolute path')
  const max = options?.maxFileBytes
  if (max !== undefined && max > INCLUDE_BYTES) throw new CarveOptionError('maxFileBytes', `above the cap of ${INCLUDE_BYTES} bytes`)
  return fileResolver(realpathSync(resolve(root)), {}, options)
}
