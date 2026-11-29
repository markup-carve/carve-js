import { expect, test } from 'vitest'
import { fix } from '../public/index.ts'
import { lint } from './lint.ts'

test('lint visits table, quoted, controlled, and opaque nodes in source order', () => {
  const source = '# Heading\n\n> |={>} Name |= Value |\n> | a | **bold** |\n\n'
    + '%% carve-lint-disable-next-line markdown-strong-double-star\n**kept**\n\n'
    + '**fixed**\n\n```\n**opaque**\n```\n'
  expect(lint(source).map((finding) => [finding.code, finding.range?.startOffset])).toEqual([
    ['markdown-strong-double-star', 43],
    ['markdown-strong-double-star', 125],
  ])
  expect(fix(source).output).toBe(source.replace('**bold**', '*bold*').replace('**fixed**', '*fixed*'))
})
