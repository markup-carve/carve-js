// Which paths of a command line name one file (C2-T-015, C2-T-053).
import { readlinkSync, realpathSync, statSync, type BigIntStats } from 'node:fs'
import { basename, dirname, isAbsolute, resolve } from 'node:path'

/** The file at `path` past its links, or its absolute path where there is none that can be looked up. */
function identity(path: string): string {
  try {
    const { dev, ino } = statSync(path, { bigint: true })
    return `${dev}:${ino}`
  } catch { return resolve(path) }
}

/** Whether one of `files` is the file at `path`. */
export function holdsPath(files: readonly string[], path: string): boolean {
  const target = identity(path)
  return files.some((file) => file !== '-' && identity(file) === target)
}

/** Linux follows at most this many links in one path. */
const MAX_LINKS = 40
/** The shell may send several of these to one file, where the writes do not replace each other. */
const OPEN_STREAM = /^\/(?:dev\/(?:std(?:in|out|err)|fd\/\d+)|proc\/self\/fd\/\d+)$/

/** Where a write to `path`, which leads to no file, would create one; null in a loop of links. */
function futureFile(path: string): string | null {
  let at = path
  for (let links = 0; links <= MAX_LINKS; links++) {
    let target: string
    try { target = readlinkSync(at) }
    catch {
      // The native call resolves `..` behind a link as the system does; `resolve` and `join` only edit the text.
      try { return resolve(realpathSync.native(dirname(at)), basename(at)) } catch { return resolve(at) }
    }
    at = isAbsolute(target) ? target : `${dirname(at)}/${target}`
  }
  return null
}

/** The regular file that `path` leads to or would create; null for a device, a pipe or a directory. */
function regularFile(path: string): string | null {
  let status: BigIntStats
  try { status = statSync(path, { bigint: true }) } catch { return futureFile(path) }
  return status.isFile() ? `${status.dev}:${status.ino}` : null
}

function writtenFile(path: string): string | null {
  return OPEN_STREAM.test(resolve(path)) ? null : regularFile(path)
}

/** Whether a report at `report` would replace the file of `other`, an input or a path the run writes. */
export function reportReplaces(report: string, other: string, otherIs: 'input' | 'written'): boolean {
  if (resolve(report) === resolve(other)) return true
  const file = writtenFile(report)
  return file !== null && file === (otherIs === 'input' ? regularFile(other) : writtenFile(other))
}
