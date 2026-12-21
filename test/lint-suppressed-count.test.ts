import { describe, expect, it } from 'vitest'
import lintRules from '../data/lint-rules.json' with { type: 'json' }
import { CarveOptionError, createIncrementalLintSession, lint, lintWithDiagnostics, parseWithDiagnostics, prepareLint, type LintOptions } from '../src/index.ts'

const repro = Array.from({ length: 100 }, (_, index) => `{{ m${index + 1}.crv }}\n\n`).join('') + '{{ ../x.crv }}\n'
const resolver = ({ path }: { path: string }) => ({ error: path.startsWith('../') ? 'outside-root' : 'not-found' } as const)
const codes = (entries: readonly { code: string }[]) => entries.map((entry) => entry.code)

describe('C2-T-024: lintWithDiagnostics counts the include failures the cap held back', () => {
  it('lists 100 failed includes and counts the last one', () => {
    const result = lintWithDiagnostics(repro, { includes: resolver })
    expect(codes(result.diagnostics)).toEqual(Array.from({ length: 100 }, () => 'include-not-found'))
    expect(result.suppressedDiagnostics).toBe(1)
    expect(lint(repro, { includes: resolver })).toEqual(result.diagnostics)
    expect(lintWithDiagnostics(prepareLint(repro, { includes: resolver }))).toEqual(result)
  })

  it('counts 0 for a clean document and below the cap', () => {
    expect(lintWithDiagnostics('A paragraph.\n')).toEqual({ diagnostics: [], suppressedDiagnostics: 0 })
    expect(lintWithDiagnostics('A paragraph.\n', { includes: resolver })).toEqual({ diagnostics: [], suppressedDiagnostics: 0 })
    expect(lintWithDiagnostics('{{ a.crv }}\n', { includes: resolver }).suppressedDiagnostics).toBe(0)
  })

  it('counts includes without a resolver, also with includes null and from a session', () => {
    for (const options of [{}, { includes: null }]) {
      const result = lintWithDiagnostics(repro, options)
      expect([result.diagnostics.length, result.suppressedDiagnostics]).toEqual([100, 1])
    }
    const session = createIncrementalLintSession()
    session.analyze(`Text\n\n${repro}`)
    const { prepared } = session.analyze(`Texts\n\n${repro}`)
    expect(lintWithDiagnostics(prepared)).toEqual(lintWithDiagnostics(`Texts\n\n${repro}`))
  })

  it('reads a lowered maxDiagnostics', () => {
    const result = lintWithDiagnostics(repro, { includes: { resolver, maxDiagnostics: 3 } })
    expect([result.diagnostics.length, result.suppressedDiagnostics]).toEqual([3, 98])
  })

  it('counts failures in included files once', () => {
    const source = '{{ a.crv }}\n\n{{ gone.crv }}\n'
    const includes = ({ path }: { path: string }) => path === 'a.crv' ? { id: path, text: repro } : { error: 'not-found' } as const
    const result = lintWithDiagnostics(source, { includes })
    expect([result.diagnostics.length, result.suppressedDiagnostics]).toEqual([100, 2])
    expect(result.suppressedDiagnostics).toBe(parseWithDiagnostics(source, { includes }).suppressedDiagnostics)
  })
})

describe('C2-W-109: rules takes the ids of lint rules only', () => {
  const parseIds = lintRules.rules.filter((rule) => rule.channel === 'parse').map((rule) => rule.id)

  it.each(parseIds)('refuses the parse-channel id %s', (id) => {
    for (const setting of ['on', 'off']) {
      const options = { rules: { [id]: setting }, includes: resolver } as unknown as LintOptions
      for (const call of [lint, lintWithDiagnostics, prepareLint]) {
        expect(() => call(repro, options)).toThrow(new CarveOptionError('rules', `invalid rule ${id}`))
      }
    }
  })
})
