// carve#7143: the Markdown export writes GitHub heading slugs as 0.1.17 did.
import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'

const md = (source: string, smartTypography?: boolean): string =>
  toMarkdown(parse(source), smartTypography === undefined ? {} : { smartTypography }).output

describe('heading fragments are GitHub slugs (carve#7143)', () => {
  it('writes the ticket input', () => {
    expect(md("# It's here\n\nSee </#It-s-here>.\n")).toBe('# It’s here\n\nSee [It’s here](#its-here).\n')
  })

  it.each([
    ['Q&A: v1.2 (beta)', 'qa-v12-beta'], ['Q&A', 'qa'], ['a <https://e.com> b', 'a-httpsecom-b'], ['A\tB', 'ab'],
    ['snake_case word', 'snake_case-word'], ['C++ & C#', 'c--c'], ['emoji :smile: here', 'emoji--here'], ['Ünïcödé Straße', 'ünïcödé-straße'],
  ])('slugs %j as %s', (heading, slug) => {
    for (const smart of [true, false]) {
      expect(md(`{#t}\n# ${heading}\n\n[x](#t)\n`, smart)).toContain(`[x](#${slug})`)
    }
  })

  it('slugs the text the export writes', () => {
    expect(md('{#t}\n# a -- b\n\n[x](#t)\n', true)).toContain('# a – b\n\n[x](#a--b)')
    expect(md('{#t}\n# a -- b\n\n[x](#t)\n', false)).toContain('# a -- b\n\n[x](#a----b)')
  })

  it('numbers repeated slugs', () => {
    expect(md('{#t}\n## Q&A\n\n{#u}\n## Q&A\n\n[a](#t) [b](#u)\n')).toContain('[a](#qa) [b](#qa-1)')
  })
})
