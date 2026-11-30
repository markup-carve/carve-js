import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { parse, render } from '../src/index.ts'
import { exportTo, toMarkdown } from '../src/export/index.ts'
import { type Social } from '../src/options.ts'

const TEMPLATES: Social = { mentionUrl: '/people/{name}', tagUrl: '/tags/{name}' }

// The Markdown destination percent-encodes what the HTML attribute escapes, so hrefs compare decoded.
function anchors(html: string): string[] {
  const decoded = (href: string): string => decodeURI(href.replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&'))
  return [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>(.*?)<\/a>/gu)].map(([, href, text]) => `${decoded(href!)} ${text}`)
}

describe('Markdown export links a mention or a tag that social resolves (carve-php#6244)', () => {
  // Port of carve-php 0.1.18 tests/TestCase/Extension/MentionsExtensionTest.php,
  // testResolverDestinationReachesTheMarkdownRenderer.
  it('writes the released 0.1 output for a resolver', () => {
    const social: Social = { mentionUrl: '/fallback/{name}', resolveMention: () => '/people/42' }
    expect(toMarkdown(parse('@alice'), { social }).output).toBe('[@alice](/people/42)\n')
  })

  it('links a tag through its template, and keeps the bare text without a URL', () => {
    expect(toMarkdown(parse('@alice and #bug'), { social: TEMPLATES }).output).toBe('[@alice](/people/alice) and [#bug](/tags/bug)\n')
    expect(toMarkdown(parse('@alice and #bug'), { social: { tagUrl: '/t/{name}' } }).output).toBe('@alice and [#bug](/t/bug)\n')
    expect(toMarkdown(parse('@alice')).output).toBe('@alice\n')
    expect(toMarkdown(parse('@alice'), { social: { resolveMention: () => null } }).output).toBe('@alice\n')
  })

  it('writes no nested link inside a link', () => {
    expect(toMarkdown(parse('[see @alice](/u)'), { social: TEMPLATES }).output).toBe('[see @alice](/u)\n')
  })

  it('applies the URL policy to the resolved destination', () => {
    const social: Social = { resolveMention: () => 'javascript:alert(1)' }
    const result = toMarkdown(parse('@alice'), { social, urlPolicy: { deny: ['javascript'] } })
    expect(result.output).toBe('[@alice]()\n')
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['destination-denied'])
    // As the HTML render writes `<a href="">` for it under every profile that has links.
    expect(toMarkdown(parse('@alice'), { social, urlPolicy: { deny: ['javascript'] }, profile: 'comment' }).output).toBe('[@alice]()\n')
  })

  it('keeps the text under a profile without links', () => {
    expect(toMarkdown(parse('@alice'), { social: TEMPLATES, profile: 'minimal' }).output).toBe('@alice\n')
    expect(toMarkdown(parse('@alice'), { social: TEMPLATES, profile: 'comment' }).output).toBe('[@alice](/people/alice)\n')
  })

  it('takes social on the Markdown export only', () => {
    expect(() => toMarkdown(parse('@a'), { social: { mentionUrl: 1 } as unknown as Social })).toThrow(/social/u)
    expect(() => exportTo('plain', parse('@a'), { social: TEMPLATES })).toThrow(/unknown option/u)
    expect(() => exportTo('ansi', parse('@a'), { social: TEMPLATES })).toThrow(/unknown option/u)
  })

  it('reads back to the links the HTML render writes, across hosts and names', () => {
    const names = ['alice', 'bob_x', 'a.b', 'x-y', 'ü', 'a_b_c', '_q']
    const hosts = [
      (s: string): string => s, (s: string): string => `# ${s}`, (s: string): string => `- ${s}`, (s: string): string => `> ${s}`,
      (s: string): string => `| ${s} |`, (s: string): string => `*${s}*`, (s: string): string => `_a ${s} b_`,
      (s: string): string => `x ${s}, y`, (s: string): string => `[l](/u) ${s}`, (s: string): string => `t[^1]\n\n[^1]: ${s}`,
    ]
    const socials: Social[] = [
      TEMPLATES, { mentionUrl: 'https://e.com/u/{name}?q=1&r=(2)' }, { resolveTag: ({ name }) => `/t <${name}>` },
      { resolveMention: ({ name }) => `/m/${name}#x`, tagUrl: '/tag/{name}' },
    ]
    let checked = 0
    for (const name of names) {
      for (const kind of ['@', '#']) {
        for (const host of hosts) {
          for (const social of socials) {
            for (const [tail, profile] of [['', 'full'], ['.', 'comment'], [' z', 'minimal']] as const) {
              const source = `${host(`${kind}${name}${tail}`)}\n`
              const html = render(source, { social, profile })
              const output = toMarkdown(parse(source), { social, profile }).output
              const readBack = render(parse(importDocument(output, { from: 'gfm' }).source))
              expect(anchors(readBack), `${source}\n${output}`).toEqual(anchors(html))
              checked++
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(1000)
  })
})
