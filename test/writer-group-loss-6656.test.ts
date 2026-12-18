import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

it.each(['', 'p\n\n'])('reports the missing description text once after %j', prefix => {
  const input = prefix + ':: x\n: \r'
  const result = formatWithDiagnostics(input)
  expect(result.source).toBe(input + '\n')
  expect(result.diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ['structure-unspellable', `/children/${prefix ? 1 : 0}/children/1/children/0/children/0`],
  ])
})

it('retains the independent list spacing loss', () => {
  expect(formatWithDiagnostics('- a\n\n- \r').diagnostics.map(entry => entry.path)).toEqual([
    '/children/0/spacing', '/children/0/children/1/children/0/children/0',
  ])
})
