// markup-carve/carve#8728, C2-I-104: a quote behind `:` or `=` closes when nothing it could open follows it.
// The pinned cases CC-8980 to CC-8988 hold the ticket's rows; these add the shapes beside them and the other readers.
// markup-carve/carve#8989: behind `=` only, punctuation does not close it.
import { describe, expect, it } from 'vitest'
import { parse, render, smartTypographyTree, writeWithDiagnostics, type DocumentNode } from '../public/index.ts'

const quotes: [string, string][] = [
  ["Write \"Note:\" before it, or 'Tip:' instead.", 'Write “Note:” before it, or ‘Tip:’ instead.'],
  ['*"a:"* ["b="](/u) "c:"{%n%} "d="\\ e:"[f](/v)" "g:"\\\n"h="', '<strong>“a:”</strong> <a href="/u">“b=”</a> “c:” “d=”&nbsp;e:“<a href="/v">f</a>” “g:”<br>\n“h=”'],
  ['a:"\\, b:"\\* c:"... d:"--', 'a:”, b:“* c:”… d:“–'],
  ['a:"\nb="{%n%}, c:"{%n%}{%m%}d', 'a:”\nb=“, c:“d'],
  ['"c:" %% x\nd=\'e=\' %% y', '“c:”\nd=‘e=’'],
  ["j:'90s k:'t l:'", 'j:’90s k:‘t l:’'],
  ['path="./data", ext=".crv" and sep=",".', 'path=“./data”, ext=“.crv” and sep=“,”.'],
  ['"a=" b, "c="', '“a=” b, “c=”'],
  ["a='./x' b='!' c=')' d=']' e='?' f=';' g=':hover'", 'a=‘./x’ b=‘!’ c=‘)’ d=‘]’ e=‘?’ f=‘;’ g=‘:hover’'],
  ['a="\\.b" c="{%n%}.d" e="... f=\'9', 'a=“.b” c=“.d” e=“… f=’9'],
  ['selector:".x" a\\="." *b="*. [c="](/u),', 'selector:”.x” a=“.” <strong>b=”</strong>. <a href="/u">c=”</a>,'],
  ['{+"a:"+} {="b:"=} /"c:"/', '<ins>“a:”</ins> <mark>“b:”</mark> <em>“c:”</em>'],
]

/** The tree with every quote node typed as text again and without positions. */
function typed(tree: DocumentNode): DocumentNode {
  return JSON.parse(JSON.stringify(tree), (key, value: unknown) => {
    if (key === 'pos') return undefined
    const node = value as { type?: string, source?: string } | null
    return node?.type === 'smart_punctuation' && (node.source === '"' || node.source === "'")
      ? { type: 'text', value: node.source } : value
  }) as DocumentNode
}

describe('a quote behind a colon or an equals sign', () => {
  it.each(quotes)('%j', (source, content) => {
    const html = `<p>${content}</p>`
    const tree = parse(`${source}\n`)
    expect(render(tree)).toBe(html)
    const written = writeWithDiagnostics(tree)
    expect(written.diagnostics).toEqual([])
    expect(render(parse(written.source))).toBe(html)
    expect(render(smartTypographyTree(typed(tree)))).toBe(html)
  })
})
