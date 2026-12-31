import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

/** Runs `code` in a new process with the default stack: a warmed-up one has smaller frames, which hides an overflow. */
const fresh = (code) => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
const { lint } = await import('./lint/lint.ts')
const withoutPlace = ({ path, file, includedBy, ...entry }) => JSON.stringify(entry)
const compare = (texts, options = {}) => {
  const resolver = ({ path }) => ({ id: path, text: texts[Number(path.slice(1, -4))] })
  const found = lint(texts[0], { ...options, includes: { file: 'f0.crv', resolver } })
  // A file on its own has no resolver, which it reports.
  const own = texts.map((text) => lint(text, options).filter(({ code }) => code !== 'include-no-resolver').map(withoutPlace))
  const chained = texts.map((_, at) => found.filter((entry) => (entry.file ?? 'f0.crv') === 'f' + at + '.crv').map(withoutPlace))
  return { counts: own.map((entries) => entries.length), same: JSON.stringify(chained) === JSON.stringify(own),
    depths: found.map((entry) => (entry.includedBy ?? []).length) }
}
const chain = (open, rest, files, tail = '') => Array.from({ length: files }, (_, at) =>
  open + '[text][missing' + at + '] note[^x' + at + ']\\n' + rest.trimEnd() + '\\n' + rest +
  (at < files - 1 ? '{{ f' + (at + 1) + '.crv }}' : 'end') + '\\n' + tail)
console.log(JSON.stringify(${code}))`], { encoding: 'utf8' }))

const EXPECTED = { counts: Array(17).fill(2), same: true, depths: Array.from({ length: 34 }, (_, at) => Math.floor(at / 2)) }

describe('lint of a chain of deeply nested includes (C2-A-171, C2-N-085)', () => {
  it('gives the findings of 17 files with 199 nested quotes each as the files give them on their own', () => {
    expect(fresh(`compare(chain('> '.repeat(199), '> '.repeat(199), 17))`)).toEqual(EXPECTED)
  }, 60_000)

  it('gives them for nested lists', () => {
    expect(fresh(`compare(chain('- '.repeat(99), '  '.repeat(99), 17))`)).toEqual(EXPECTED)
  }, 60_000)

  it('gives them where the chain uses a snippet', () => {
    expect(fresh(`compare(chain('> '.repeat(199), '> '.repeat(199), 17, '\\n{{ $v }}\\n\\n$v: value\\n'))`).same).toBe(true)
  }, 60_000)
})
