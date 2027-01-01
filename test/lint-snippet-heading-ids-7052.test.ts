// C2-H-022, C2-N-097, C2-W-150: the id of a heading with a snippet use is the slug of its expanded text.
import { describe, expect, it } from 'vitest'
import { createIncrementalLintSession } from '../lint/incremental.ts'
import { lint, render } from '../src/index.ts'

const VALUE = '{$name}: Acme\n\n'
const HEADING = '# Install {{ $name }}\n\n'
const codes = (source: string, options = {}): string[] => lint(source, options).map((entry) => entry.code)

describe('references to a heading with a snippet value', () => {
  it.each<[string, string, string[]]>([
    ['the id of the render', `${VALUE}${HEADING}See [the install](#Install-Acme) and </#Install-Acme>.\n`, ['snippet-in-heading-id']],
    ['the id without the value', `${VALUE}${HEADING}See [the install](#Install) and </#Install>.\n`,
      ['snippet-in-heading-id', 'broken-fragment-link', 'broken-crossref']],
    ['the expanded text', `${VALUE}${HEADING}See [the install][Install Acme] and [Install Acme][].\n`, ['snippet-in-heading-id']],
    ['the text without the value', `${VALUE}${HEADING}See [the install][Install] and [Install][].\n`,
      ['snippet-in-heading-id', 'unresolved-reference-link', 'unresolved-reference-link']],
    ['an authored id', `${VALUE}{#setup}\n${HEADING}See [the install](#setup) and </#setup>.\n`, []],
    ['the expanded text above an authored id', `${VALUE}{#setup}\n${HEADING}See [Install Acme][].\n`, []],
    ['no snippet', '# Install Acme\n\nSee [the install](#Install-Acme) and </#Install-Acme>.\n', []],
    ['a definition below the heading', `${HEADING}See </#Install-Acme>.\n\n{$name}: Acme\n`, ['snippet-in-heading-id']],
    ['a value that uses a value', `{$a}: Ac{{ $b }}\n\n{$b}: me\n\n# Install {{ $a }}\n\nSee </#Install-Acme>.\n`, ['snippet-in-heading-id']],
    ['a heading in a quote', `${VALUE}> # Install {{ $name }}\n\nSee </#Install-Acme>.\n`, ['snippet-in-heading-id']],
    ['the counter of a repeated id', `${VALUE}# Install Acme\n\n${HEADING}See </#Install-Acme-2> and [b](#Install-Acme-2).\n`, ['snippet-in-heading-id']],
  ])('%s', (_name, source, expected) => {
    expect(codes(source)).toEqual(expected)
    const html = render(source)
    // The lint findings and the render agree on what resolves.
    expect(html.includes('&lt;/#') || html.includes(']['))
      .toBe(expected.some((code) => code === 'broken-crossref' || code === 'unresolved-reference-link'))
  })

  it('names the expanded id where only the case differs', () => {
    const found = lint(`${VALUE}${HEADING}See </#install-acme>, [a](#install-acme) and [install acme][].\n`)
    expect(found.map((entry) => entry.code)).toEqual(['snippet-in-heading-id', 'broken-crossref', 'broken-fragment-link', 'unresolved-reference-link'])
    expect(found[1]?.message).toContain('the id Install-Acme differs only in case')
    expect(found[2]?.message).toContain('the id "Install-Acme" differs only in case')
    expect(found[3]?.message).toContain('the label Install Acme differs only in case')
  })

  it('reads the heading id mode', () => {
    const source = (id: string): string => `${VALUE}${HEADING}See </#${id}>.\n`
    expect(codes(source('install-acme'), { headingIds: 'lower' })).toEqual(['snippet-in-heading-id'])
    expect(codes(source('Install-Acme'), { headingIds: 'off' })).toEqual(['broken-crossref'])
  })

  it('finds the same in an incremental lint when the value changes', () => {
    const source = (value: string): string => `{$name}: ${value}\n\n${HEADING}See </#Install-Acme>.\n`
    const session = createIncrementalLintSession()
    for (const value of ['Acme', 'Other', 'Acme']) {
      expect(session.analyze(source(value)).diagnostics).toEqual(lint(source(value)))
    }
  })
})

describe('an id that only a snippet value has', () => {
  const messages = (source: string): string[] => lint(source).filter((entry) => entry.code !== 'unused-snippet').map((entry) => entry.message)
  const MISSING = 'Cross-reference </#A> has no matching heading id; it renders as the literal text "</#A>".'

  // C2-A-039: a copy drops the id, so no element carries it.
  it('is no target that the message may name', () => {
    expect(messages('{$v}: [x]{#A}\n\n{{ $v }} </#A>\n')).toEqual([MISSING])
    expect(messages('{$v}: *b [x]{#A}*\n\n{{ $v }} </#A>\n')).toEqual([MISSING])
  })

  it('leaves the message for the same id outside the value', () => {
    expect(messages('{$v}: [x]{#A}\n\n[y]{#A} </#A>\n')).toEqual([expect.stringContaining('names the id "A", which is on a span')])
  })
})
