import { expect, it } from 'vitest'
import { CarveWriteError, parse, write, writeWithDiagnostics } from '../src/index.ts'

// C2-B-197 and C2-B-198. The editor must clear a stale role before calling the writer.
it.each([
  { role: 'image', source: '![a\nb](/u)\n' },
  { role: 'math', source: '$$`a\nb`\n' },
] as const)('writes multiline $role content only as an ordinary paragraph', ({ role, source }) => {
  const tree = parse(source)
  const paragraph = tree.children[0]
  if (paragraph?.type !== 'paragraph') throw new Error('Expected a paragraph')
  expect(paragraph.role).toBeUndefined()
  expect(writeWithDiagnostics(tree)).toEqual({ source, diagnostics: [] })

  paragraph.role = role
  expect(() => write(tree)).toThrow(CarveWriteError)
  expect(writeWithDiagnostics(tree).diagnostics).toMatchObject([
    { code: 'field-unspellable', path: '/children/0/role' },
  ])
})
