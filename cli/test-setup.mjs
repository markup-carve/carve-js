import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'

const builtEntry = process.env.CARVE_CLI_TEST_ENTRY
if (builtEntry) {
  const spawnSync = childProcess.spawnSync
  childProcess.spawnSync = (command, args, options) => {
    if (command === process.execPath && Array.isArray(args) && /(?:^|\/)cli\/main\.ts$/.test(args[0])) {
      return spawnSync(command, [builtEntry, ...args.slice(1)], options)
    }
    return spawnSync(command, args, options)
  }
  syncBuiltinESMExports()
}
