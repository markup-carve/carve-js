import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { Linter, type Linter as LinterType } from 'eslint'
import { describe, expect, it } from 'vitest'
import { complexityPlugin } from '../eslint.config.mjs'

const linter = new Linter({ configType: 'flat' })
const config: LinterType.Config[] = [{
  plugins: { carve: complexityPlugin },
  rules: { complexity: ['error', 15], 'carve/no-complexity-disable': 'error' },
  linterOptions: { reportUnusedDisableDirectives: 'off' as const },
}]

describe('complexity disable directives', () => {
  it('reports an inline disable', () => {
    const messages = linter.verify('// eslint-disable-next-line complexity\nconst answer = 1', config)
    expect(messages.map(message => message.ruleId)).toEqual(['carve/no-complexity-disable'])
  })

  it('accepts a disable of an unrelated rule', () => {
    const messages = linter.verify('// eslint-disable-next-line no-console -- logs on purpose\nconsole.log(1)', [...config, { rules: { 'no-console': 'error' } }])
    expect(messages).toHaveLength(0)
  })

  it('accepts code without a disable', () => {
    const messages = linter.verify('const answer = 1', config)
    expect(messages).toHaveLength(0)
  })
})

// A bare `eslint-disable` also switches the rule above off, so only a scan of the sources can see it.
const ROOTS = ['src', 'public', 'cli', 'test', 'scripts', 'lint', 'migrate', 'proptest', 'extensions', 'import', 'upgrade']
const DIRECTIVE = /eslint-disable(?:-next-line|-line)?(?=[\s*]|$)([^\n]*)/g

function offending(text: string): string[] {
  const found: string[] = []
  for (const match of text.matchAll(DIRECTIVE)) {
    const rules = (match[1] ?? '').replace(/\*\/.*$/, '').replace(/--.*$/, '').trim()
    if (rules === '' || /\b(?:complexity|cognitive-complexity)\b/.test(rules)) found.push(match[0].trim())
  }
  return found
}

describe('source tree', () => {
  it('holds no complexity or bare disable directive', () => {
    const root = new URL('..', import.meta.url)
    const files = execFileSync('git', ['ls-files', '--', ...ROOTS.map(dir => `${dir}/*.ts`), ...ROOTS.map(dir => `${dir}/*.mts`)], { cwd: root, encoding: 'utf8' })
      .split('\n').filter(file => file !== '' && !file.startsWith('upgrade/engine-0.1/') && file !== 'test/no-complexity-disable.test.ts')
    const hits = files.flatMap(file => offending(readFileSync(new URL(file, root), 'utf8')).map(directive => `${file}: ${directive}`))
    expect(hits).toEqual([])
  })

  it('sees the directives it forbids', () => {
    expect(offending('/* eslint-disable */')).toHaveLength(1)
    expect(offending('// eslint-disable-next-line complexity -- why')).toHaveLength(1)
    expect(offending('// eslint-disable-next-line no-console -- logs on purpose')).toHaveLength(0)
  })
})
