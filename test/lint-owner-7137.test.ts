import { afterEach, expect, it } from 'vitest'
import { lint } from '../lint/lint.ts'

const rule = 'block-opener-overindented'

function warnings(source: string, mode: 'data' | 'code') {
  process.env.CARVE_LINT_RULES = mode
  return lint(source, { rules: { [rule]: 'on' } }).filter((entry) => entry.code === rule).map((entry) => [entry.range?.startOffset ?? 0, entry.message] as const)
}

afterEach(() => { delete process.env.CARVE_LINT_RULES })

it.each(['data', 'code'] as const)('carve#7137: an attribute line above a footnote is not its start line (%s rules)', (mode) => {
  expect(warnings('x[^f]\n\n{.c}\n[^f]: > x\n', mode)).toEqual([])
  const body = warnings('x[^f]\n\n{.c}\n[^f]: n\n\n      ***\n', mode)
  expect(body).toHaveLength(1)
  expect(body[0]?.[1]).toMatch(/^This thematic break is indented 4 columns past the content column of its footnote body/)
})

it.each(['data', 'code'] as const)('carve#7137: attribute and comment lines above a footnote leave its findings as without them (%s rules)', (mode) => {
  const prefixes = ['{.c}\n', '{#i}\n', '%% c\n{.c}\n', '{#i}\n%% c\n{.c}\n', '{title="[^f]:"}\n', '{.c}\r\n']
  const openers = ['> x', '# h', '***', '| a |']
  for (const prefix of prefixes) for (const opener of openers) for (let spaces = 6; spaces <= 9; spaces++) {
    for (const body of [`[^f]: ${opener}\n`, `[^f]: n\n\n${' '.repeat(spaces)}${opener}\n`, `[^f]:${' '.repeat(spaces - 5)}${opener}\n`]) {
      const plain = `x[^f]\n\n${body}`
      const source = `x[^f]\n\n${prefix}${body}`
      const shifted = warnings(source, mode).map(([start, message]) => [start - prefix.length, message] as const)
      expect(shifted, JSON.stringify(source)).toEqual(warnings(plain, mode))
    }
  }
})
