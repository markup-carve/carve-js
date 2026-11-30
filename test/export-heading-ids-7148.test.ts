import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

describe('cross-references in the exports follow the heading ids of the parse (carve#7148)', () => {
  const source = '# Getting Started\n\nSee </#Getting-Started>.\n'

  it('leaves a reference unresolved where the HTML of the same option does', () => {
    expect(render(source, { headingIds: 'lower' })).toContain('<p>See &lt;/#Getting-Started&gt;.</p>')
    const tree = parse(source, { headingIds: 'lower' })
    expect(toMarkdown(tree).output).toBe('# Getting Started\n\nSee </#Getting-Started>.\n')
    for (const write of [toPlainText, toAnsi]) expect(write(tree).output).toContain('\nSee </#Getting-Started>.\n')
  })

  it('resolves the reference the ids of the parse name', () => {
    const tree = parse('# Getting Started\n\nSee </#getting-started>.\n', { headingIds: 'lower' })
    expect(toMarkdown(tree).output).toBe('# Getting Started\n\nSee [Getting Started](#getting-started).\n')
    expect(toPlainText(tree).output).toBe('Getting Started\n\nSee Getting Started.\n')
  })

  it('resolves no generated id under off', () => {
    const tree = parse(source, { headingIds: 'off' })
    expect(toPlainText(tree).output).toBe('Getting Started\n\nSee </#Getting-Started>.\n')
  })

  it('resolves a heading that holds a snippet use as the HTML does', () => {
    const source = '{$v}: Big Name\n\n# Go {{ $v }}\n\nSee </#Go-Big-Name> and </#go-big-name>.\n'
    expect(render(source)).toContain('<p>See <a href="#Go-Big-Name">Go Big Name</a> and &lt;/#go-big-name&gt;.</p>')
    expect(toPlainText(parse(source)).output).toContain('\nSee Go Big Name and </#go-big-name>.\n')
    expect(render(source, { headingIds: 'lower' })).toContain('<p>See &lt;/#Go-Big-Name&gt; and <a href="#go-big-name">Go Big Name</a>.</p>')
    expect(toPlainText(parse(source, { headingIds: 'lower' })).output).toContain('\nSee </#Go-Big-Name> and Go Big Name.\n')
  })

  it('regenerates snippet heading ids under the value of the parse when the ids fit several values', () => {
    const source = '{$v}: Big Name\n\n# go {{ $v }}\n\nSee </#go-Big-Name> and </#go-big-name>.\n'
    expect(render(source, { headingIds: 'lower' })).toContain('<p>See &lt;/#go-Big-Name&gt; and <a href="#go-big-name">go Big Name</a>.</p>')
    const tree = parse(source, { headingIds: 'lower' })
    expect(toPlainText(tree).output).toContain('\nSee </#go-Big-Name> and go Big Name.\n')
    expect(toMarkdown(tree).output).toContain('\nSee </#go-Big-Name> and [go Big Name](#go-big-name).\n')
    expect(toPlainText(parse(source)).output).toContain('\nSee go Big Name and </#go-big-name>.\n')
  })

  it('infers the value again when an edit left ids the resolved value does not give', () => {
    const tree = parse('{$v}: Big Name\n\n# go {{ $v }}\n\nSee </#Go-Big-Name> and </#go-big-name>.\n', { headingIds: 'lower' })
    const heading = tree.children.find((child) => child.type === 'heading')!
    const text = heading.children[0]!
    if (text.type === 'text') text.value = 'Go '
    heading.generatedId = 'Go'
    expect(toPlainText(tree).output).toContain('\nSee Go Big Name and </#go-big-name>.\n')
  })

  it('keeps keep-case for a tree that was not resolved', () => {
    const tree = parse(source, { headingIds: 'lower' })
    delete tree.stages
    for (const child of tree.children) if (child.type === 'heading') delete child.generatedId
    expect(toPlainText(tree).output).toBe('Getting Started\n\nSee Getting Started.\n')
  })
})
