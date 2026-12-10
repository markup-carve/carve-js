import { describe, expect, it } from 'vitest'
import { parse, renderWithDiagnostics } from '../src/api.ts'
import { withSnippetLimits } from '../src/harness-limits.ts'
import { documentOf, paragraph } from './support/tree.ts'

function run(body: string, profile: string, limit: number): { html: string, budget: number } {
  const out = withSnippetLimits({ derivedTextBytes: limit },
    () => renderWithDiagnostics(`{#h}\n= ABC\n\n${body}\n`, { profile: profile as 'comment' }))
  return { html: out.html, budget: out.diagnostics.filter((entry) => entry.code === 'derived-text-budget').length }
}

describe('a degraded resolved cross-reference draws on the derived-text budget (carve#7990, C2-H-201)', () => {
  it.each(['comment', 'minimal'])('writes its key past the budget under %s and reports once', (profile) => {
    expect(run('</#h> </#h> </#h>', profile, 3)).toEqual({ html: '<p># ABC</p>\n<p>ABC h h</p>', budget: 1 })
  })

  it('charges the labels in a block degraded as a whole in the order they are written', () => {
    expect(run('| </#h> | </#h> |', 'comment', 3)).toEqual({ html: '<p># ABC</p>\n<p>ABC | h</p>', budget: 1 })
  })

  it('charges the labels inside a link that comment writes as text', () => {
    expect(run('[</#h> </#h>](javascript:x)', 'comment', 3)).toEqual({ html: '<p># ABC</p>\n<p>ABC h</p>', budget: 1 })
  })

  it('charges a link written as text in output order, before a later reference', () => {
    expect(run('[</#h>](javascript:x) </#h>', 'comment', 3)).toEqual({ html: '<p># ABC</p>\n<p>ABC h</p>', budget: 1 })
  })

  it('writes the link text of a reference inside a text-only link nested in a link (C2-H-177)', () => {
    expect(run('[a [</#h>](javascript:y) b](/u) </#h>', 'comment', 3))
      .toEqual({ html: '<p># ABC</p>\n<p><a href="/u" rel="nofollow ugc">a ABC b</a> h</p>', budget: 1 })
  })

  it('charges nothing for a note that is not written', () => {
    expect(run('a[^n] </#h>\n\n[^n]: </#h>', 'comment', 3)).toEqual({ html: '<p># ABC</p>\n<p>a[^n] ABC</p>', budget: 0 })
  })

  it('charges nothing for a cross-reference in metadata, which is not written', () => {
    const tree = parse('{#h}\n= ABC\n\n</#h>\n')
    tree.metadata = { title: [{ type: 'xref', key: 'h', namespace: 'heading' }] }
    const out = withSnippetLimits({ derivedTextBytes: 3 }, () => renderWithDiagnostics(tree, { profile: 'comment' }))
    expect(out.html).toBe('<p># ABC</p>\n<p>ABC</p>')
    expect(out.diagnostics.map((entry) => entry.code)).not.toContain('derived-text-budget')
  })

  it('writes and charges the xrefDisplay form inside a link written as text', () => {
    const tree = documentOf(
      {
        type: 'paragraph', role: 'image', attrs: { id: 'fig' }, children: [{ type: 'image', src: 'x', alt: 'x' }],
        caption: { type: 'caption', children: [paragraph('Figure ', { type: 'caption_number' }, ': Long title')] },
      },
      paragraph({ type: 'link', href: 'javascript:x', children: [{ type: 'xref', key: 'fig', namespace: 'heading', display: 'title' }] }),
    )
    const html = (limit: number): string => withSnippetLimits({ derivedTextBytes: limit },
      () => renderWithDiagnostics(tree, { profile: 'comment', xrefDisplay: true })).html
    expect(html(10)).toContain('<p>Long title</p>')
    expect(html(9)).toContain('<p>fig</p>')
  })

  it('leaves a render within the budget as it was', () => {
    expect(run('</#h> </#h>', 'comment', 6)).toEqual({ html: '<p># ABC</p>\n<p>ABC ABC</p>', budget: 0 })
  })
})
