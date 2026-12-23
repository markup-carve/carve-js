// The clause cases of a `spec/0.2/conformance` directory. A specification that splits them holds one file per lead
// clause in `clause-cases/`; an older pin holds `clause-cases.json`.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const CONFORMANCE = join(import.meta.dirname, '../data/conformance')

/** The files that hold the cases, relative to `directory`. */
export function clauseCaseFiles(directory: string = CONFORMANCE): string[] {
  if (!existsSync(join(directory, 'clause-cases'))) return ['clause-cases.json']
  return readdirSync(join(directory, 'clause-cases')).filter((name) => name.endsWith('.json')).sort()
    .map((name) => `clause-cases/${name}`)
}

/** Every clause case, by the number of its id where the cases are split over files. */
export function readClauseCases<T extends { id: string }>(directory: string = CONFORMANCE): T[] {
  const files = clauseCaseFiles(directory)
  const cases = files.flatMap((file) => (JSON.parse(readFileSync(join(directory, file), 'utf8')) as { cases: T[] }).cases)
  return files[0] === 'clause-cases.json' ? cases : cases.sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3)))
}
