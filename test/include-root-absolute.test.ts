// carve#7115: ports the 0.1.17 test `test/a-blank-include-root-configures-no-root.test.ts`. C2-N-014 refuses a
// configured root that is not absolute; a host left with no resolver keeps the directive unexpanded and reads no file
// (C2-N-003). 0.2 still lists the unread directive, as include-clauses.test.ts pins.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { includeDependencies, parse, render, type IncludeResolver } from '../public/index.ts'
import { fileSystemResolver } from '../public/node.ts'
import { CarveOptionError } from '../src/options.ts'

const cwd = process.cwd()
afterEach(() => process.chdir(cwd))

function tryResolver(root: string): IncludeResolver | undefined {
  try { return fileSystemResolver(root) } catch (error) {
    if (error instanceof CarveOptionError) return undefined
    throw error
  }
}

describe('fileSystemResolver root (carve#7115)', () => {
  it('refuses an empty, blank or relative root, so the directive stays literal', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'carve-root-')))
    writeFileSync(join(dir, 'child.crv'), 'CHILD-CONTENT-MARKER\n')
    mkdirSync(join(dir, '   '))
    writeFileSync(join(dir, '   ', 'child.crv'), 'CHILD-CONTENT-MARKER\n')
    process.chdir(dir)
    const source = '{{ child.crv }}\n'
    for (const root of ['', '   ', '\t', '.', 'sub', './']) {
      expect(() => fileSystemResolver(root)).toThrow(CarveOptionError)
      const resolver = tryResolver(root)
      const options = resolver === undefined ? {} : { includes: resolver }
      expect(render(source, options)).toBe('<p>{{ child.crv }}</p>')
      expect(includeDependencies(parse(source, options))).toEqual([{ path: 'child.crv', read: false }])
    }
  })

  it('reads below an absolute root', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'carve-root-')))
    writeFileSync(join(dir, 'child.crv'), 'CHILD-CONTENT-MARKER\n')
    const resolver = fileSystemResolver(dir)
    expect(render('{{ child.crv }}\n', { includes: resolver })).toBe('<p>CHILD-CONTENT-MARKER</p>')
  })
})
