import { existsSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Node resolves symlinks in import.meta.url but not in process.argv[1].
export function isMain(moduleUrl, entry = process.argv[1]) {
  return Boolean(entry) && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(moduleUrl))
}
