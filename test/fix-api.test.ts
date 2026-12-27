import { describe, expect, it } from 'vitest'
import { fixSource } from '../lint/fix.ts'
import { CarveOptionError, type Diagnostic, fix, fixableRules, fixEdits, lint, render, type SourceEdit } from '../public/index.ts'

const allFixable = { rules: Object.fromEntries(fixableRules.map((rule) => [rule, 'on'])) } as Parameters<typeof lint>[1]

function applyEdits(source: string, edits: readonly SourceEdit[]): string {
  const bytes = new TextEncoder().encode(source)
  let output = ''
  let at = 0
  for (const edit of [...edits].sort((a, b) => a.startOffset - b.startOffset)) {
    output += new TextDecoder().decode(bytes.subarray(at, edit.startOffset)) + edit.replacement
    at = edit.endOffset
  }
  return output + new TextDecoder().decode(bytes.subarray(at))
}

function refusedOption(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(CarveOptionError)
    return (error as CarveOptionError).option
  }
  throw new Error('the call was not refused')
}

describe('fix', () => {
  it('pins a snippet heading id and updates links and cross-references', () => {
    const source = '{$v}: 2.4\n\n= Upgrade to Orbit {{ $v }}\n\n[go](#Upgrade-to-Orbit-2-4) and </#Upgrade-to-Orbit-2-4>\n'
    const output = fix(source).output
    expect(output).toBe('{$v}: 2.4\n\n{#Upgrade-to-Orbit}\n= Upgrade to Orbit {{ $v }}\n\n[go](#Upgrade-to-Orbit) and </#Upgrade-to-Orbit>\n')
    expect(fix(output).output).toBe(output)
    expect(render(output)).toBe(render(source).replaceAll('Upgrade-to-Orbit-2-4', 'Upgrade-to-Orbit'))
    const finding = lint(source).find((entry) => entry.code === 'snippet-in-heading-id')!
    expect(applyEdits(source, fixEdits(source, finding)!)).toBe(output)
  })

  it('keeps headings in quotes and list items', () => {
    const definition = '{$v}: 2.4\n\n'
    expect(fix(definition + '> = H {{ $v }}\n').output).toBe(definition + '> {#H}\n> = H {{ $v }}\n')
    expect(fix(definition + '- = H {{ $v }}\n').output).toBe(definition + '- {#H}\n  = H {{ $v }}\n')
    expect(fix(definition + '# H {{ $v }}\n').output).toBe(definition + '{#H}\n# H {{ $v }}\n')
  })

  it('updates a reference definition without changing its link text', () => {
    const source = '{$v}: 2.4\n\n= H {{ $v }}\n\n[go][target]\n\n[target]: #H-2-4\n'
    expect(fix(source).output).toBe('{$v}: 2.4\n\n{#H}\n= H {{ $v }}\n\n[go][target]\n\n[target]: #H\n')
  })

  it('leaves headings without usable or available ids', () => {
    const definition = '{$v}: 2.4\n\n'
    const authored = definition + '{.x}\n= H {{ $v }}\n'
    expect(fix(authored).output).toBe(definition + '{.x}\n{#H}\n= H {{ $v }}\n')
    const taken = definition + '{#H}\n= Other\n\n= H {{ $v }}\n'
    expect(fix(taken).output).toBe(taken)
    const generated = definition + '= H\n\n= H {{ $v }}\n'
    expect(fix(generated).output).toBe(generated)
    const empty = definition + '= {{ $v }}\n'
    expect(fix(empty).output).toBe(empty)
    const duplicate = definition + '{$w}: x\n\n= H {{ $v }}\n\n= H {{ $w }}\n'
    expect(fix(duplicate).output.match(/\{#H\}/g)).toHaveLength(1)
  })
  it('leaves a heading whose id another heading follows', () => {
    const source = '{$v}: 2.4.0\n\n= A {{ $v }}\n\n= A 2.4.0\n\nSee </#A-2-4-0-2>.\n'
    expect(fix(source).output).toBe(source)
  })
  it('fixEdits leaves a heading whose references follow another id mode', () => {
    const source = '{$v}: 2.4\n\n= Upgrade {{ $v }}\n\n[x](#upgrade-2-4)\n'
    const found = lint(source, { headingIds: 'lower' }).find((entry) => entry.code === 'snippet-in-heading-id')!
    expect(fixEdits(source, found)).toBeNull()
    expect(fix(source, { headingIds: 'lower' }).output).toContain('{#upgrade}\n= Upgrade {{ $v }}\n\n[x](#upgrade)')
  })
  it.each([
    ['a text fragment link', '[go](#H-2-4:~:text=foo)\n'],
    ['an id in raw HTML', '```=html\n<p id="H">x</p>\n```\n'],
    ['an id reference in raw HTML', '```=html\n<p aria-labelledby="a H-2-4">x</p>\n```\n'],
    ['a raw link with a character reference', '```=html\n<a href="&#35;H-2-4">x</a>\n```\n'],
    ['an include', '{{ other.crv }}\n'],
  ])('leaves a heading in a document with %s', (_name, tail) => {
    const source = '{$v}: 2.4\n\n= H {{ $v }}\n\n' + tail
    expect(fix(source).output).toBe(source)
  })
  it('leaves a heading that raw HTML links to', () => {
    const source = '{$v}: 2.4\n\n= H {{ $v }}\n\n```=html\n<a href="#H-2-4">x</a>\n```\n'
    expect(fix(source).output).toBe(source)
  })
  it('leaves a heading that raw HTML text-fragment links to', () => {
    const source = '{$v}: 2.4\n\n= H {{ $v }}\n\n```=html\n<a href="#H-2-4:~:text=foo">x</a>\n```\n'
    expect(fix(source).output).toBe(source)
  })
  it('keeps a percent-encoded reference to the old id', () => {
    const source = '{$v}: 2.4.0\n\n= Größe {{ $v }}\n\n[x](#Gr%C3%B6%C3%9Fe-2-4-0)\n'
    expect(fix(source).output).toBe(source)
  })
  it('does not edit a definition label when its destination encodes the old id', () => {
    const source = '{$v}: 2.4\n\n= H {{ $v }}\n\n[x#H-2-4]: #H%2D2%2D4\n'
    expect(fix(source).output).toBe(source)
  })
  it.each([
    ['= Größe {{ $v }}\n', '{id="Größe"}\n= Größe {{ $v }}\n'],
    ['- > = B {{ $v }}\n', '- > {#B}\n  > = B {{ $v }}\n'],
    ['1. x\n\n   = C {{ $v }}\n', '1. x\n\n   {#C}\n   = C {{ $v }}\n'],
    [': t\n\n- [ ] = D {{ $v }}\n', ': t\n\n- [ ] {#D}\n      = D {{ $v }}\n'],
  ])('adds the id line in front of %j', (heading, fixed) => {
    const definition = 'Über {{ $v }}\n\n{$v}: 2.4.0\n\n'
    const result = fix(definition + heading)
    expect(result.output).toBe(definition + fixed)
    expect(fix(result.output).output).toBe(result.output)
  })
  it('rewrites as carve lint --fix does', () => {
    const result = fix('**bold** and ~~strike~~\n', { rules: { 'djot-plus-bullet': 'off' } })
    expect(result.output).toBe('*bold* and {~strike~}\n')
    expect(result.applied).toEqual({ 'markdown-strong-double-star': 1, 'markdown-strikethrough-double-tilde': 1 })
    expect(JSON.parse(JSON.stringify(result))).toEqual(result)
  })

  it('fixes two-star pairs next to letters even when the replacement stays text', () => {
    for (const source of ['x**b**y', 'x**b** y', 'x **b**y']) {
      expect(lint(source).some((entry) => entry.code === 'markdown-strong-double-star')).toBe(true)
      expect(fix(source).output).toBe(source.replaceAll('**', '*'))
    }
  })

  it('withholds a partial double-star fix when another pair on the line cannot hold', () => {
    const source = '**_**a_b**_**\n'
    expect(fix(source).output).toBe(source)
  })

  it.each([
    ['a:kbd[b]:kbd[c]', 'a:kbd\\[b\\][c]{kbd}'],
    ['[q]:kbd[c]', '\\[q\\][c]{kbd}'],
    ['[*q*]:kbd[c]', '\\[*q*\\][c]{kbd}'],
    ['*[q]:kbd[c]*', '*\\[q\\][c]{kbd}*'],
    [':kbd[[q]:kbd[c]]', '[\\[q\\][c]{kbd}]{kbd}'],
    ['a]:kbd[c]', 'a][c]{kbd}'],
  ])('escapes the brackets before a former semantic name that would make a reference of it, in %s', (source, expected) => {
    expect(fix(source, { upgrade: true }).output).toBe(expected)
  })

  it.each([
    ['[[*q*]:kbd[c]]{.x}', '[\\[*q*\\][c]{kbd}]{.x}'],
    ['[[*q*]:kbd[c]](/u)', '[\\[*q*\\][c]{kbd}](/u)'],
    ['*[[/q/]:kbd[c]]{.x}*', '*[\\[/q/\\][c]{kbd}]{.x}*'],
    ['[[q[z]{.y}]:kbd[c]]{.x}', '[\\[q[z]{.y}\\][c]{kbd}]{.x}'],
    ['[[q[z](/v)]:kbd[c]]{.x}', '[\\[q[z](/v)\\][c]{kbd}]{.x}'],
    ['[{+[q+} b]:kbd[c]]{.x}', '[{+\\[q+} b\\][c]{kbd}]{.x}'],
    ['[[a {+q]:kbd[c]+}]{.x}', '[\\[a {+q\\][c]{kbd}+}]{.x}'],
  ])('escapes both brackets of a pair that a mark, a span or a link splits, in %s', (source, expected) => {
    expect(fix(source, { upgrade: true }).output).toBe(expected)
  })

  it.each([
    ['[foo] and [bar]:kbd[c]', '[foo] and \\[bar\\][c]{kbd}'],
    ['[a [b] c]:kbd[d]', '\\[a [b] c\\][d]{kbd}'],
    ['[a\n\nb]:kbd[c]', '[a\n\nb][c]{kbd}'],
  ])('leaves the other brackets before a former semantic name, in %s', (source, expected) => {
    expect(fix(source, { upgrade: true }).output).toBe(expected)
  })

  it('escapes the brackets behind very many others', () => {
    const before = ']'.repeat(140_000)
    expect(fix(`${before} [q]:kbd[c]`, { upgrade: true }).output).toBe(`${before} \\[q\\][c]{kbd}`)
  })

  it('matches the CLI fix pass on each habit', () => {
    for (const source of ['**a**\n', '~~a~~\n', 'a _b_ c\n', 'snake_case_name\n', 'H~2~O\n', 'x^2^\n', 'a =b= c\n', '+ a\n+ b\n',
      '# Title ##  \n', 'a\n\n---\n', 'Text\n+ x\n']) {
      expect(fix(source)).toEqual(fixSource(source, {}))
    }
  })

  it('keeps a rule off that rules turns off', () => {
    expect(fix('**a**\n', { rules: { 'markdown-strong-double-star': 'off' } })).toEqual({ output: '**a**\n', applied: {} })
  })

  it('refuses includes and bad options', () => {
    expect(refusedOption(() => fix('a', { includes: () => null } as never))).toBe('includes')
    expect(refusedOption(() => fix('a', 'x' as never))).toBe('fix')
    expect(refusedOption(() => fix(1 as never))).toBe('source')
    expect(refusedOption(() => fix('a', { rules: { nope: 'on' } } as never))).toBe('rules')
  })

  it('lists the fixable rules', () => {
    expect(fixableRules).toContain('markdown-strong-double-star')
    expect(Object.isFrozen(fixableRules)).toBe(true)
  })
})

describe('fixEdits', () => {
  it('gives the byte ranges and replacements of one finding', () => {
    const source = 'ä **bold**\n'
    const finding = lint(source).find((entry) => entry.code === 'markdown-strong-double-star')!
    const edits = fixEdits(source, finding)
    expect(edits).toEqual([{ startOffset: 3, endOffset: 5, replacement: '*' }, { startOffset: 9, endOffset: 11, replacement: '*' }])
    expect(applyEdits(source, edits!)).toBe('ä *bold*\n')
  })

  it('agrees with fix for a document with one finding per rule', () => {
    for (const source of ['**a**\n', '~~a~~\n', 'a _b_ c\n', 'snake_case_name\n', 'x^2^\n', 'a =b= c\n', '+ a\n', '# Title ##  \n', 'a\n\n---\n']) {
      const findings = lint(source, allFixable).filter((entry) => fixEdits(source, entry) !== null)
      expect(findings).toHaveLength(1)
      expect(applyEdits(source, fixEdits(source, findings[0]!)!)).toBe(fix(source, allFixable).output)
    }
  })

  it('returns null where the rule has no fix or the fix would not hold', () => {
    const source = 'Text\n+ x\n'
    const bullet = lint(source, allFixable).find((entry) => entry.code === 'djot-plus-bullet')!
    expect(fixEdits(source, bullet)).toBeNull()
    const other: Diagnostic = { code: 'a11y/image-alt', severity: 'warning', channel: 'lint', message: '', range: { startOffset: 0, endOffset: 2 } }
    expect(fixEdits('![](a.png)', other)).toBeNull()
    const outside: Diagnostic = { ...bullet, code: 'markdown-strong-double-star', range: { startOffset: 0, endOffset: 99 } }
    expect(fixEdits('**a**', outside)).toBeNull()
  })

  it('offers each choice where fix leaves two rules on one range to the author', () => {
    const source = 'a ~x~ b\n'
    const options = { upgrade: true, rules: { 'djot-subscript-tilde': 'on' } } as const
    expect(fix(source, options).output).toBe(source)
    const choices = lint(source, options).map((entry) => fixEdits(source, entry)).filter((edits) => edits !== null)
    expect(choices.map((edits) => applyEdits(source, edits)).sort()).toEqual(['a {,x,} b\n', 'a {~x~} b\n'])
  })

  it('refuses a source or diagnostic of the wrong type', () => {
    expect(refusedOption(() => fixEdits(1 as never, {} as never))).toBe('source')
    expect(refusedOption(() => fixEdits('a', null as never))).toBe('diagnostic')
  })
})
