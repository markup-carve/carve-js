import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../public/export.ts'

const md = (source: string): string => toMarkdown(parse(source)).output

describe('released Markdown export behavior', () => {
  // Port of 0.1.17 test/a-multi-blank-code-payload-reaches-the-markdown-target.test.ts.
  it('keeps every blank line in a fenced code payload (carve#7104)', () => {
    for (const language of ['', 'js', 'text']) {
      for (let before = 0; before < 5; before++) {
        for (let middle = 0; middle < 6; middle++) {
          for (let after = 0; after < 5; after++) {
            const content = `${'\n'.repeat(before)}x\n${'\n'.repeat(middle)}y${'\n'.repeat(after)}`
            const source = `\`\`\`${language}\n${content}\n\`\`\`\n`
            const expected = `\`\`\`${language}\n${content}\n\`\`\`\n`
            expect(md(source), source).toBe(expected)
          }
        }
      }
    }
  })

  // Port of PHP 0.1.18 tests/MarkdownExportCommonMarkSweepTest.php.
  it('does not number fragments for headings in unused footnotes (carve#7110)', () => {
    expect(md('</#H>\n\n[^n]: # H\n\n[^m]: # H\n\ny[^m]\n')).toBe(
      '[H](#h)\n\ny[^m]\n\n[^n]: # H\n[^m]: # H\n')
    for (let index = 0; index < 100; index++) {
      for (let unused = 1; unused <= 5; unused++) {
        const label = `Heading ${index}`
        const hidden = Array.from({ length: unused }, (_, at) => `[^n${at}]: # ${label}\n`).join('\n')
        const source = `</#Heading-${index}>\n\n${hidden}\n[^visible]: # ${label}\n\ny[^visible]\n`
        expect(md(source).startsWith(`[${label}](#heading-${index})\n`), source).toBe(true)
      }
    }
  })

  // Port of 0.1.17 test/a-figure-group-degrades-deterministically.test.ts.
  it('keeps a cross-reference to a heading inside a figure group (carve-js#5852)', () => {
    expect(md('See </#Inner-heading>.\n\n::: figure\n## Inner heading\n\n![x](x.png)\n^ (a) x\n:::\n^ Figure #: G\n')).toBe(
      'See [Inner heading](#inner-heading).\n\n## Inner heading\n\n![x](x.png)\n\n*(a) x*\n\n**Figure 1: G**\n')
    for (let index = 0; index < 100; index++) {
      for (let level = 1; level <= 5; level++) {
        const heading = `Panel ${index}`
        const source = `See </#Panel-${index}>.\n\n::: figure\n${'#'.repeat(level)} ${heading}\n\n![x](x.png)\n:::\n`
        expect(md(source).startsWith(`See [${heading}](#panel-${index}).\n`), source).toBe(true)
      }
    }
  })
})
