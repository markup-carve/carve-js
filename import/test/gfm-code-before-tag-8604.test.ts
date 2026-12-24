import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const losses = (result: ReturnType<typeof importDocument>): string[] =>
  result.diagnostics.filter(entry => entry.channel === 'render-loss').map(entry => entry.code)

describe('carve#8604: a code span glued to a raw span imports with a braced comment', () => {
  it.each(['markdown', 'gfm'] as const)('%s keeps the code span and the tag', from => {
    const result = importDocument('Type: `number`<br>\nDefault: `1`\n', { from })
    expect(result.source).toBe('Type: `number`{%%}`<br>`{=html}\nDefault: `1`\n')
    expect(losses(result)).toEqual([])
    expect(render(result.source)).toBe('<p>Type: <code>number</code>&lt;br&gt;\nDefault: <code>1</code></p>')
  })

  it.each([
    ['`a`<br>`b`', '`a`{%%}`<br>`{=html}`b`\n'],
    ['*`a`<br>*', '/`a`{%%}`<br>`{=html}/\n'],
    ['[`a`<br>](u)', '[`a`{%%}`<br>`{=html}](u)\n'],
    ['`` `a` ``<br>', '`` `a` ``{%%}`<br>`{=html}\n'],
    ['`a`<!-- c -->`b`', '`a`{%%}`<!-- c -->`{=html}`b`\n'],
    ['| a |\n|-|\n| `a`<br>x |', '|= a |\n| `a`{%%}`<br>`{=html}x |\n'],
    ['x[^1]\n\n[^1]: `a`<br>', 'x[^1]\n\n[^1]: `a`{%%}`<br>`{=html}\n'],
    // The other order and a mark between the two need no comment.
    ['<br>`a`', '`<br>`{=html}`a`\n'],
    ['*`a`*<br>', '/`a`/`<br>`{=html}\n'],
  ])('imports %j', (input, source) => {
    const result = importDocument(input + '\n', { from: 'gfm' })
    expect(result.source).toBe(source)
    expect(losses(result)).toEqual([])
  })

  it('separates math from a tag, and Djot runs an empty attribute list parted', () => {
    expect(importDocument('$x$<br>\n', { from: 'gfm', math: true }).source).toBe('$`x`{%%}`<br>`{=html}\n')
    expect(importDocument('`a`{}`<br>`{=html}\n', { from: 'djot' }).source).toBe('`a`{%%}`<br>`{=html}\n')
    expect(importDocument('`a`{.k}`<br>`{=html}\n', { from: 'djot' }).source).toBe('`a`{.k}`<br>`{=html}\n')
    expect(importDocument('`a`{lang=en}`<br>`{=html}\n', { from: 'djot' }).source).toBe('`a`{:en}`<br>`{=html}\n')
  })

  // carve-js#6813: a title is no `children` list.
  it.each([
    ['::: note\n{.admonition-title}\n`a`<br>\n\nbody\n:::', '::: note "`a`{%%}`<br>`{=html}"\nbody\n:::\n'],
    ['::: note\n{.admonition-title}\n**`a`<br>**\n\nbody\n:::', '::: note "*`a`{%%}`<br>`{=html}*"\nbody\n:::\n'],
    ['::: note\n{.admonition-title}\nt\n\n`a`<br>\n:::', '::: note "t"\n`a`{%%}`<br>`{=html}\n:::\n'],
    ['- ::: note\n  {.admonition-title}\n  `a`<br>\n\n  body\n  :::', '- ::: note "`a`{%%}`<br>`{=html}"\n  body\n  :::\n'],
  ])('separates the runs of a title in %j', (input, source) => {
    const result = importDocument(input + '\n', { from: 'gfm', fencedDivs: true, attributes: true })
    expect(result.source).toBe(source)
    expect(losses(result)).toEqual([])
  })
})
