import { describe, expect, it } from 'vitest'
import { fixSource } from '../lint/fix.ts'
import { fix, fixEdits, lint, render } from '../public/index.ts'

const plusOn = { rules: { 'plus-attach': 'on' } } as Parameters<typeof lint>[1]

const rules = (source: string): string[] => lint(source).map((finding) => finding.code)

describe('a reference that resolves before a fix resolves after it (carve#8817)', () => {
  it.each([
    ['the definition stays in use', 'See [**N**].\n\nSee [x][**N**].\n\n[**N**]: /u\n'],
    ['an image uses the label too', 'See [~~N~~].\n\nSee ![~~N~~][].\n\n[~~N~~]: /u\n'],
    ['the definition comes first', '[**N**]: /u\n\nSee [x][**N**].\n\nSee [**N**][].\n'],
    ['another definition would take it over', '[**N**]\n\n[**N**]: /u\n[*N*]: /v\n\n[x][*N*]\n'],
  ])('leaves the label alone where %s', (_name, source) => {
    const result = fix(source)
    expect(result.output).toBe(source)
    expect(result.applied).toEqual({})
    expect(rules(result.output).some((code) => code.startsWith('markdown-str'))).toBe(true)
  })

  it.each([
    ['a reference', '[[a][x]][N]\n\n[x]: /x\n'],
    ['an inline link', '[[a](/x)][N]\n'],
    ['a cross-reference', '[see </#X> b][N]\n\n# X\n'],
    ['an autolink', '[see <https://e.org> b][N]\n'],
  ])('leaves only the heading alone where %s would come to stand in a link', (_name, text) => {
    const source = `# N ##\n\n~~old~~\n\n${text}`
    expect(fix(source).output).toBe(source.replace('~~old~~', '{~old~}'))
  })

  it('leaves only the heading alone that a link names by its id', () => {
    const options = { rules: { 'djot-intraword-underscore': 'on' } } as Parameters<typeof fix>[1]
    expect(fix('# a_N_b\n\n~~old~~\n\n[t](#a-N-b)\n', options).output).toBe('# a_N_b\n\n{~old~}\n\n[t](#a-N-b)\n')
  })

  it('gives no edit of a heading that a definition in use names by its id', () => {
    const edits = (source: string): unknown => fixEdits(source, lint(source).find(({ code }) => code.startsWith('markdown-str'))!)
    expect(edits('# a~~N~~b\n\n[t][x]\n\n[x]: #a-N-b\n')).toBeNull()
    expect(edits('[x]: #a-N-b\n\n# a~~N~~b\n\n[t][x]\n')).toBeNull()
    expect(edits('# a~~N~~b\n\n[x]: #a-N-b\n')).toHaveLength(2)
    expect(edits('# **N**\n\n[t][x]\n\n[x]: #N\n')).toHaveLength(2)
  })

  it('still fixes a label that changes in every place', () => {
    expect(fix('# **N**\n\nSee [**N**][] and [**N**][].\n').output).toBe('# *N*\n\nSee [*N*][] and [*N*][].\n')
  })

  it('keeps the labels written inside a kept label', () => {
    const source = '[x [**N**]][**M**]\n\n[**M**] [**N**]\n\n[**M**]: /m\n[**N**]: /n\n'
    expect(fix(source).output).toBe(source)
  })

  it('reads heading ids as the lint does', () => {
    const options = { headingIds: 'lower', rules: { 'djot-intraword-underscore': 'on' } } as Parameters<typeof fix>[1]
    expect(fix('# a_N_b\n\n# A N b\n\n[t](#a-n-b)\n\n**x**\n', options).output).toBe('# a_N_b\n\n# A N b\n\n[t](#a-n-b)\n\n*x*\n')
  })

  it.each([
    ['a reference in the file', '# **N**\n\n{{ i.crv }}\n', 'See [x][**N**].\n'],
    ['a reference in the file to the second heading', '# **N**\n\n# *N*\n\n{{ i.crv }}\n', 'See [x][*N*]\n'],
    ['a reference to a heading in the file', '# **N**\n\n[*N*][]\n\n{{ i.crv }}\n', '# *N*\n'],
    ['a definition that would take it over', '{{ i.crv }}\n\n[**N**][] [*N*][]\n\n[*N*]: /main\n', '# **N**\n'],
    ['a definition in another included file', '# **N**\n\n{{ s.crv }}\n\n{{ i.crv }}\n\n# *N*\n', 'See [x][**N**].\n'],
    ['a link in the file that would come to stand in another one', '# N ##\n\n{{ i.crv }}\n', '[[a](/x)][N]\n'],
  ])('keeps the target over an include: %s', (_name, source, text) => {
    const files = new Map([['i.crv', text], ['s.crv', '[**N**]: /s\n']])
    const includes = { file: 'main.crv', resolver: ({ path }: { path: string }) => ({ text: files.get(path) ?? '', id: path }) }
    expect(fixSource(`${source}\n~~old~~\n`, { includes }).output).toBe(`${source}\n{~old~}\n`)
  })
})

describe('a fix outside the label is made (carve#8818)', () => {
  it.each([
    ['between the label and the definition', '[**N**] and ~~old~~.\n\n[**N**]: /u\n', '[**N**] and {~old~}.\n\n[**N**]: /u\n'],
    ['of the same rule', '[**N**] and **old**.\n\n[**N**]: /u\n', '[**N**] and *old*.\n\n[**N**]: /u\n'],
    ['in the text of the reference', '[**x**][**N**]\n\n[**N**]\n\n[**N**]: /u\n', '[*x*][**N**]\n\n[**N**]\n\n[**N**]: /u\n'],
    ['in the text of a footnote', '[^**f**] [**N**]\n\n[**N**]: /u\n\n[^**f**]: **foot**\n', '[^**f**] [**N**]\n\n[**N**]: /u\n\n[^**f**]: *foot*\n'],
    ['of a heading that no longer has the label', '[**N**]: /u\n\n# **N**\n\n[**N**]\n', '[**N**]: /u\n\n# *N*\n\n[**N**]\n'],
    ['beside the only edit that ends an abbreviation', '*[HTML]: Hy\n\n~~one~~\n\n~~a~~HTML~~s~~.\n\n**two**\n', '*[HTML]: Hy\n\n{~one~}\n\n~~a~~HTML~~s~~.\n\n*two*\n'],
    ['behind the link that holds an abbreviation', '*[HTML]: H\n\n~~one~~\n\n[HTML](/u)**b** x\n', '*[HTML]: H\n\n{~one~}\n\n[HTML](/u)**b** x\n'],
    ['of a heading that would take a label over that stays', '[**N**] [**N**][]\n\n[**N**]: /u\n\n# **N**\n', '[**N**] [**N**][]\n\n[**N**]: /u\n\n# *N*\n'],
    ['beside text that would come to be a link around another one', '# N a\n\n[**N** [a](/x)][]\n\n**b**\n', '# N a\n\n[**N** [a](/x)][]\n\n*b*\n'],
    ['of a heading that a link names in the text of a dead one', '# Q ##\n\n# N ##\n\n[see </#Q>][N]\n', '# Q\n\n# N ##\n\n[see </#Q>][N]\n'],
  ])('%s', (_name, source, output) => {
    expect(fix(source).output).toBe(output)
    expect(fix(output).output).toBe(output)
  })

  it('leaves out only the heading that would take a label over', () => {
    const source = '# a ##\n\n~~x~~ **b**\n\n# a\n\nSee [a][].\n'
    const { output } = fix(source)
    expect(output).toBe('# a ##\n\n{~x~} *b*\n\n# a\n\nSee [a][].\n')
    expect(render(output)).toContain(/<a [^>]*>/.exec(render(source))![0])
  })

  it('makes the bullets of a list alike where an item ends in a kept label', () => {
    const options = { rules: { 'djot-plus-bullet': 'on' } } as Parameters<typeof fix>[1]
    expect(fix('+ one\n+ see [**N**]\n\n[**N**]: /u\n', options).output).toBe('- one\n- see [**N**]\n\n[**N**]: /u\n')
  })

  it('leaves out a fix right behind a reference', () => {
    const source = '[y]:kbd[b]\n\n:kbd[c]\n\n[y]: /u\n'
    expect(fix(source, { upgrade: true }).output).toBe(source.replace(':kbd[c]', '[c]{kbd}'))
  })

  it('makes a fix behind a byte order mark', () => {
    expect(fix('\ufeffSee [a] and **b**.\n\n[a]: /u\n').output).toBe('\ufeffSee [a] and *b*.\n\n[a]: /u\n')
  })

  it('rewrites a block around a kept label', () => {
    expect(fix('> a\n+\nb [**N**] ~~c~~\n\n[**N**]: /u\n', plusOn).output).toBe('> a\n>\n> b [**N**] {~c~}\n\n[**N**]: /u\n')
  })
})

describe('the cost of a label that stays (carve-js#6915)', () => {
  const source = (count: number): string => `See [**N**].\n\n${'New :kbd[b] two.\n\n'.repeat(count)}[**N**]: /u\n`

  it('fixes everything between the label and its definition within the smoke budget', () => {
    const started = process.cpuUsage()
    const result = fix(source(4_000), { upgrade: true })
    const used = process.cpuUsage(started)
    expect(result.output).toBe(source(4_000).replaceAll(':kbd[b]', '[b]{kbd}'))
    expect((used.user + used.system) / 1_000).toBeLessThan(20_000)
  }, 60_000)
})
