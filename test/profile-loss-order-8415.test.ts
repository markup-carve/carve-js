// C2-H-205 and C2-X-036: the losses of a profile follow the output, in its order and in the copy of an extension it holds.
import { describe, expect, it } from 'vitest'
import { details, listTable, spoiler, tableOfContents, tabs } from '../public/extensions.ts'
import { type Block, type DocumentNode, type Inline } from '../src/ast.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'
import { parse, render, type RenderOptions, renderWithDiagnostics } from '../src/index.ts'
import { element, fragment, text } from '../src/extensions/output.ts'
import type { ExtensionDefinition, ExtensionRenderer } from '../src/extensions/types.ts'
import { withSnippetLimits } from '../src/harness-limits.ts'

const DETAILS = '::: details "Test"\n`<b>hi</b>`{=html}\n:::\n'
const DEGRADED = 'profile-construct-degraded'
const FALLBACK = 'extension-fallback-rendered'

function losses(source: string, options: RenderOptions = {}): string[] {
  return renderWithDiagnostics(source, { profile: 'article', ...options }).diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)
}

function withRenderer(render: NonNullable<ExtensionRenderer['render']>): RenderOptions {
  return { extensions: details().extensions, renderers: { 'carve.details': { version: '1', render } } }
}

describe('losses in an extension', () => {
  const { extensions } = details()

  it('reports the fallback, then what the profile degraded in it', () => {
    expect(losses(DETAILS, { extensions })).toEqual([`${FALLBACK} /children/0`, `${DEGRADED} /children/0/fallback/1/children/0`])
  })

  it('counts the copy that is not written for no limit', () => {
    const result = renderWithDiagnostics(DETAILS, { extensions, profile: 'article', maxLosses: 1 })
    expect(result.diagnostics.map(({ code }) => code)).toEqual([FALLBACK])
    expect(result.suppressedDiagnostics).toBe(1)
    expect(() => render(DETAILS, { ...details(), profile: 'article', strictLosses: true }))
      .toThrow(new RegExp(`: ${DEGRADED}$`, 'u'))
  })

  it('names the slots that a renderer wrote', () => {
    expect(losses('::: details "T `<s>`{=html}"\n`<b>`{=html}\n:::\n', details())).toEqual([
      `${DEGRADED} /children/0/slots/title/1`, `${DEGRADED} /children/0/slots/body/0/children/0`,
    ])
    expect(losses('::: details "` <s> `{=html}"\nx\n:::\n', details())).toEqual([`${DEGRADED} /children/0/slots/title/0`])
  })

  it('leaves out a slot that the renderer did not write', () => {
    const title = withRenderer((node, host) => host.inlines(node.type === 'block_extension' ? node.slots?.['title'] ?? [] : []))
    expect(losses('::: details "T `<s>`{=html}"\n`<b>`{=html}\n:::\n', title)).toEqual([`${DEGRADED} /children/0/slots/title/1`])
  })

  it('names the fallback that a renderer returned', () => {
    const fallback = withRenderer((node, host) => host.blocks(node.type === 'block_extension' ? node.fallback : []))
    expect(losses(DETAILS, fallback)).toEqual([`${DEGRADED} /children/0/fallback/1/children/0`])
  })

  it('follows the nodes that a renderer takes from both copies or copies itself', () => {
    const mixed = withRenderer((node, host) => fragment(node.type === 'block_extension'
      ? [host.inlines(node.slots?.['title'] ?? []), host.blocks(node.fallback.slice(1))] : []))
    expect(losses('::: details "T `<i>`{=html}"\n`<b>`{=html}\n:::\n', mixed)).toEqual([
      `${DEGRADED} /children/0/slots/title/1`, `${DEGRADED} /children/0/fallback/1/children/0`,
    ])
    const copied = withRenderer((node, host) => host.blocks(structuredClone(node.type === 'block_extension' ? node.slots?.['body'] ?? [] : [])))
    expect(losses('::: details "T `<i>`{=html}"\n`<b>`{=html}\n:::\n', copied)).toEqual([`${DEGRADED} /children/0/slots/body/0/children/0`])
  })

  it('reports each of two equal nodes that a renderer copied', () => {
    const copied = withRenderer((node, host) => {
      const body = node.type === 'block_extension' ? node.slots?.['body']?.[0] : undefined
      return host.inlines(structuredClone(body?.type === 'paragraph' ? body.children : []))
    })
    expect(losses('::: details\n`<b>`{=html} *x* `<b>`{=html}\n:::\n', copied)).toEqual([
      `${DEGRADED} /children/0/slots/body/0/children/0`, `${DEGRADED} /children/0/slots/body/0/children/4`,
    ])
  })

  it('reports a construct without output only in the copy that is written', () => {
    const source = '::: details\na\n\n> ```=html\n> ```\n:::\n'
    expect(losses(source, details())).toEqual([`${DEGRADED} /children/0/slots/body/1/children/0`])
    expect(losses(source, withRenderer(() => text('other')))).toEqual([])
  })

  it('follows the order in which a renderer writes the slots', () => {
    const swapped = withRenderer((node, host) => fragment(node.type === 'block_extension'
      ? [host.blocks(node.slots?.['body'] ?? []), host.inlines(node.slots?.['title'] ?? [])] : []))
    expect(losses('::: details "T `<i>`{=html}"\n![a](javascript:x) `<b>`{=html}\n:::\n\n`<u>`{=html}\n', swapped)).toEqual([
      'destination-denied /children/0/slots/body/0/children/0/src', `${DEGRADED} /children/0/slots/body/0/children/2`,
      `${DEGRADED} /children/0/slots/title/1`, `${DEGRADED} /children/1/children/0`,
    ])
    const table = '::: list-table "C `<i>`{=html}"\n- - ![a](javascript:x)\n  - b\n- - c\n  - d\n:::\n'
    expect(losses(table, listTable())[0]).toMatch(/^profile-construct-degraded .*(title|caption)/u)
  })

  it('reports a construct without output beside written siblings', () => {
    expect(losses('::: details\n```=html\n```\n\na\n:::\n', details())).toEqual([`${DEGRADED} /children/0/slots/body/0`])
  })

  it('follows a renderer that interleaves the content of its slots', () => {
    const source = ':::: tabs\n::: tab "A"\n![a](javascript:x)\n:::\n\n::: tab "B `<i>`{=html}"\nb\n:::\n::::\n'
    expect(losses(source, tabs({ mode: 'aria' }))).toEqual([
      `${DEGRADED} /children/0/slots/tabs/1/slots/title/1`, 'destination-denied /children/0/slots/tabs/0/slots/body/0/children/0/src',
    ])
  })

  it('orders and locates the losses of the render in a copy', () => {
    const copied = withRenderer((node, host) => host.blocks(structuredClone(node.type === 'block_extension' ? node.slots?.['body'] ?? [] : [])))
    expect(losses('::: details\n`<b>`{=html} ![a](javascript:x)\n:::\n', copied)).toEqual([
      `${DEGRADED} /children/0/slots/body/0/children/0`, 'destination-denied /children/0/slots/body/0/children/2/src',
    ])
  })

  it('asks the renderer of a nested extension', () => {
    const nested = withRenderer((node, host) => {
      if (node.type !== 'block_extension') return host.blocks([])
      const body = node.slots?.['body'] ?? []
      return body[0]?.type === 'block_extension' ? host.blocks(body) : host.inlines(node.slots?.['title'] ?? [])
    })
    expect(losses(':::: details "O"\n::: details "I"\n`<b>`{=html}\n:::\n::::\n', nested)).toEqual([])
  })

  it('names the slots of a tab, which the renderer of the tabs writes', () => {
    expect(losses(':::: tabs\n::: tab "T `<i>`{=html}"\n`<b>`{=html}\n:::\n::::\n', tabs())).toEqual([
      `${DEGRADED} /children/0/slots/tabs/0/slots/title/1`, `${DEGRADED} /children/0/slots/tabs/0/slots/body/0/children/0`,
    ])
  })

  it('names a cell of a list table', () => {
    const found = losses('::: list-table\n- - a\n  - `<b>`{=html}\n- - c\n  - d\n:::\n', listTable())
    expect(found).toEqual([`${DEGRADED} /children/0/slots/rows/0/children/0/children/0/children/1/children/0/children/0`])
  })

  it('reads the content of an extension once for all its losses', () => {
    const start = performance.now()
    const body = '`<b>`{=html} '.repeat(20_000)
    expect(renderWithDiagnostics(`::: details\n${body}\n:::\n`, { ...details(), profile: 'article', maxLosses: 1 }).suppressedDiagnostics).toBe(19_999)
    expect(performance.now() - start).toBeLessThan(5_000)
  })

  it('names the fallback after a renderer failure', () => {
    const failing = withRenderer(() => { throw new Error('no') })
    expect(losses(DETAILS, failing)).toEqual([
      'extension-renderer-failed /children/0', `${DEGRADED} /children/0/fallback/1/children/0`,
    ])
  })

  it('reports an extension that the profile refuses once', () => {
    expect(losses(DETAILS, { extensions, profile: 'comment' })).toEqual([`${DEGRADED} /children/0`])
  })

  it('names the children or the fallback of an inline extension', () => {
    const source = ':spoiler[a `<b>`{=html}]\n'
    expect(losses(source, { extensions: spoiler().extensions }))
      .toEqual([`${FALLBACK} /children/0/children/0`, `${DEGRADED} /children/0/children/0/fallback/1`])
    expect(losses(source, spoiler())).toEqual([`${DEGRADED} /children/0/children/0/children/1`])
  })

  it('follows an extension inside the slot of another one', () => {
    const both = { extensions: [...extensions, ...spoiler().extensions], renderers: { ...details().renderers, ...spoiler().renderers } }
    expect(losses('::: details "T"\n:spoiler[`<b>`{=html}]\n:::\n', both))
      .toEqual([`${DEGRADED} /children/0/slots/body/0/children/0/children/0`])
  })

  it('reports a heading in the table of contents and at its own place', () => {
    const toc = tableOfContents()
    const found = losses('# a `<b>`{=html}\n', toc)
    expect(found.at(-1)).toBe(`${DEGRADED} /children/1/children/1`)
    expect(found).toHaveLength(2)
  })
})

describe('losses in the order of the render', () => {
  it('puts a refused destination before a later degraded node', () => {
    expect(losses('![a](javascript:x)\n\n`<i>`{=html}\n')).toEqual([
      'destination-denied /children/0/children/0/src', `${DEGRADED} /children/1/children/0`,
    ])
  })

  it('reports the body of a note where the notes are written', () => {
    expect(losses('a[^n]\n\n[^n]: `<b>`{=html}\n\n`<i>`{=html}\n')).toEqual([
      `${DEGRADED} /children/2/children/0`, `${DEGRADED} /children/1/children/0/children/0`,
    ])
    expect(losses('a^[`<b>`{=html}]\n\n`<i>`{=html}\n')).toEqual([
      `${DEGRADED} /children/1/children/0`, `${DEGRADED} /children/0/children/1/children/0`,
    ])
    expect(losses('a[^n]\n\n::: footnotes\n:::\n\n[^n]: `<b>`{=html}\n\n`<i>`{=html}\n')).toEqual([
      `${DEGRADED} /children/2/children/0/children/0`, `${DEGRADED} /children/3/children/0`,
    ])
  })

  it('orders two notes by their references', () => {
    expect(losses('a[^m] b[^n]\n\n[^n]: `<b>`{=html}\n\n[^m]: `<i>`{=html}\n')).toEqual([
      `${DEGRADED} /children/2/children/0/children/0`, `${DEGRADED} /children/1/children/0/children/0`,
    ])
  })

  it('reports a table caption before the cells', () => {
    expect(losses('|= ![a](javascript:x) |\n| b |\n^ `<b>`{=html}\n')).toEqual([
      `${DEGRADED} /children/0/caption/children/0/children/0`,
      'destination-denied /children/0/children/0/children/0/children/0/children/0/children/0/src',
    ])
  })

  it('gives no entry for a note without a reference', () => {
    expect(losses('a\n\n[^n]: `<b>`{=html}\n')).toEqual([])
  })
})

describe('losses of an export', () => {
  const document = parse(DETAILS, { extensions: details().extensions })

  it.each([['Markdown', toMarkdown], ['plain text', toPlainText], ['ANSI', toAnsi]])('names the fallback in %s', (_, write) => {
    const paths = write(document, { profile: 'article' }).diagnostics.filter(({ code }) => code === DEGRADED).map(({ path }) => path)
    expect(paths).toEqual(['/children/0/fallback/1/children/0'])
  })

  it.each([['Markdown', toMarkdown], ['plain text', toPlainText], ['ANSI', toAnsi]])('puts the notes last in %s', (_, write) => {
    const notes = parse('a[^n]\n\n::: footnotes\n:::\n\n`<i>`{=html}\n\n[^n]: `<b>`{=html}\n')
    const paths = write(notes, { profile: 'article' }).diagnostics.filter(({ code }) => code === DEGRADED).map(({ path }) => path)
    expect(paths).toEqual(['/children/2/children/0', '/children/3/children/0/children/0'])
  })

  it.each([['Markdown', toMarkdown], ['plain text', toPlainText]])('reports an inline note at its mark in %s', (_, write) => {
    const notes = parse('a^[`<b>`{=html}]\n\n`<i>`{=html}\n')
    const paths = write(notes, { profile: 'article' }).diagnostics.filter(({ code }) => code === DEGRADED).map(({ path }) => path)
    expect(paths).toEqual(['/children/0/children/1/children/0', '/children/1/children/0'])
  })
})

it('puts the caption of a Markdown table behind the losses of its cells', () => {
  const table = parse('| `<b>`{=html} |\n^ c `<i>`{=html}\n')
  expect(toMarkdown(table, { profile: 'article' }).diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)).toEqual([
    `${DEGRADED} /children/0/children/0/children/0/children/0/children/0/children/0`,
    'markdown-caption-flattened /children/0', `${DEGRADED} /children/0/caption/children/0/children/1`,
  ])
})

it('puts the caption of a Markdown list table behind the losses of its cells', () => {
  const table = parse('::: list-table "C"\n- - `<b>`{=html}\n  - b\n- - c\n  - d\n:::\n', { extensions: listTable().extensions })
  expect(toMarkdown(table, { profile: 'article' }).diagnostics.map(({ code }) => code).filter((code) => code !== 'extension-fallback-rendered'))
    .toEqual([DEGRADED, 'markdown-caption-flattened'])
})

it('reports nothing for the slots of an extension without a fallback in an export', () => {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', extensions: [{ name: 'x.y', version: '1', required: false, slots: ['a'] }],
    children: [{ type: 'block_extension', name: 'x.y', version: '1', children: [], fallback: [],
      slots: { a: [{ type: 'raw_block', format: 'html', value: '<b>' }] } }] }
  expect(toPlainText(document, { profile: 'article' }).diagnostics.filter(({ code }) => code === DEGRADED)).toEqual([])
})

it('gives the tree back as it was', () => {
  const shared: Block[] = [{ type: 'raw_block', format: 'html', value: '<b>' }]
  const document: DocumentNode = { type: 'document', astVersion: '3.0', extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }], children: [
    { type: 'block_extension', name: 'x.y', version: '1', children: shared, fallback: shared },
  ] }
  const before = JSON.stringify(document.children)
  renderWithDiagnostics(document, { profile: 'article' })
  toMarkdown(document, { profile: 'article' })
  expect(JSON.stringify(document.children)).toBe(before)
})

describe('losses that leave nothing', () => {
  const EMPTY = '::: details "T"\n``` =html\n```\n:::\n'

  it('reports a slot that became empty where a renderer returned its list', () => {
    expect(losses(EMPTY, details())).toEqual([`${DEGRADED} /children/0/slots/body/0`])
    expect(losses(EMPTY, withRenderer((node, host) => host.blocks(node.slots?.['body'] ?? [])))).toEqual([`${DEGRADED} /children/0/slots/body/0`])
  })

  it.each([['Markdown', toMarkdown], ['plain text', toPlainText]])('reports a fallback that became empty in %s', (_, write) => {
    const document = parse('::: details\n``` =html\n```\n:::\n', { extensions: details().extensions })
    expect(write(document, { profile: 'article' }).diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)).toContain(`${DEGRADED} /children/0/fallback/0`)
  })

  it('keeps the place between the siblings', () => {
    expect(losses('::: details "T"\na\n\n![b](javascript:x)\n\n``` =html\n```\n:::\n', details())).toEqual([
      'destination-denied /children/0/slots/body/1/children/0/src', `${DEGRADED} /children/0/slots/body/2`,
    ])
  })
})

it('reads the renderer of an extension inside the copy of a cell', () => {
  const [table, inline] = [listTable(), spoiler()]
  const options = { extensions: [...table.extensions, ...inline.extensions], renderers: { ...table.renderers, ...inline.renderers } }
  const found = losses('::: list-table\n- - a\n  - :spoiler[A `<b>`{=html} B]\n- - c\n  - d\n:::\n', options)
  expect(found).toHaveLength(1)
})

describe('copies that a renderer made', () => {
  it.each([['sealed', Object.seal], ['frozen', Object.freeze]])('names a %s node', (_, close) => {
    const render = withRenderer((node, host) => host.blocks((node.slots?.['body'] ?? []).map((block) => {
      const copy = structuredClone(block) as Block
      close(copy)
      if (copy.type === 'paragraph') copy.children.forEach((child) => close(child))
      return copy
    })))
    expect(losses(DETAILS, render)).toEqual([`${DEGRADED} /children/0/slots/body/0/children/0`])
  })

  it.each<[string, (block: Block) => Block]>([['deep', (block) => structuredClone(block) as Block], ['shallow', (block) => ({ ...block })]])(
    'tells a %s copy of the fallback from an equal slot', (_, copy) => {
      expect(losses(DETAILS, withRenderer((node, host) => host.blocks(((node.fallback ?? []) as Block[]).map(copy)))))
        .toEqual([`${DEGRADED} /children/0/fallback/1/children/0`])
    })
})

it('orders the losses of a title that Markdown rewrites', () => {
  const document = parse('::: note "`<b>`{=html} [x](javascript:y)"\na\n:::\n')
  expect(toMarkdown(document, { profile: 'article' }).diagnostics.map(({ code }) => code).filter((code) => code !== 'markdown-container-flattened'))
    .toEqual([DEGRADED, 'destination-denied'])
})

it.each(['', 'x '])('puts the caption of a Markdown list table before the losses in it after "%s"', (text) => {
  const document = parse(`::: list-table "${text}\`<b>\`{=html}"\n- - a\n  - b\n- - c\n  - d\n:::\n`, { extensions: listTable().extensions })
  expect(toMarkdown(document, { profile: 'article' }).diagnostics.map(({ code }) => code).filter((code) => code !== FALLBACK))
    .toEqual(['markdown-caption-flattened', DEGRADED])
})

it('reports a degraded block of a cell that the renderer unwraps', () => {
  expect(losses('::: list-table\n- - a\n  - ``` =html\n    <b>\n    ```\n- - c\n  - d\n:::\n', listTable())).toHaveLength(1)
})

it('reports nothing for an empty slot that a renderer ignored', () => {
  const source = '::: details "T"\n``` =html\n```\n:::\n'
  expect(losses(source, withRenderer(() => text('other')))).toEqual([])
  expect(losses(source, withRenderer((node, host) => host.inlines((node.slots?.['title'] ?? []) as Inline[])))).toEqual([])
})

it('finds the renderer of an extension inside a copy', () => {
  const inner = ':::: details "O"\n::: details "I"\n`<b>`{=html}\n:::\n::::\n'
  const shallow = withRenderer((node, host) => host.blocks(((node.slots?.['body'] ?? []) as Block[]).map((block) => ({ ...block }))))
  expect(losses(inner, shallow)).toEqual([`${DEGRADED} /children/0/slots/body/0/slots/body/0/children/0`])
})

it('matches a copy with its fields in another order', () => {
  const render = withRenderer((node, host) => host.blocks((structuredClone(node.slots?.['body'] ?? []) as Block[]).map((block) => {
    if (block.type !== 'paragraph') return block
    const { children, ...rest } = block
    return { children, ...rest }
  })))
  expect(losses('::: details\n`<b>`{=html} ![a](javascript:x)\n:::\n', render)).toEqual([
    `${DEGRADED} /children/0/slots/body/0/children/0`, 'destination-denied /children/0/slots/body/0/children/2/src',
  ])
})

it('finds the neighbors of many dropped blocks once', () => {
  const source = `::: details "T"\n${'a\n\n``` =html\n```\n\n'.repeat(6000)}:::\n`
  const start = performance.now()
  expect(renderWithDiagnostics(source, { profile: 'article', extensions: details().extensions, maxLosses: 1 }).suppressedDiagnostics).toBe(6000)
  expect(performance.now() - start).toBeLessThan(4000)
})

it('finds what is unchanged in a copy that the renderer changed', () => {
  const render = withRenderer((node, host) => host.blocks((structuredClone(node.slots?.['body'] ?? []) as Block[])
    .map((block) => ({ ...block, attrs: { classes: ['k'] } }))))
  expect(losses(DETAILS, render)).toEqual([`${DEGRADED} /children/0/slots/body/0/children/0`])
})

it('names a copy where no loss of the profile stands in an extension', () => {
  const render = withRenderer((node, host) => host.blocks(structuredClone(node.slots?.['body'] ?? []) as Block[]))
  expect(losses('`<b>`{=html}\n\n::: details\n![a](javascript:x)\n:::\n', render)).toEqual([
    `${DEGRADED} /children/0/children/0`, 'destination-denied /children/1/slots/body/0/children/0/src',
  ])
})

it('puts the loss of an element behind the content before it', () => {
  const render = withRenderer((node, host) => fragment([
    host.blocks((node.slots?.['body'] ?? []) as Block[]), element('a', [['href', 'javascript:x']], []), host.blocks((node.slots?.['body'] ?? []) as Block[]),
  ]))
  expect(losses(DETAILS, render).map((loss) => loss.split(' ')[0])).toEqual([DEGRADED, 'destination-denied'])
})

describe('a title that stands behind the content', () => {
  it('of the directive that places the notes', () => {
    const source = '::: footnotes "T `<b>`{=html}"\na `<i>`{=html}\n:::\n\n'
    expect(losses(`${source}x[^n]\n\n[^n]: y\n`)).toEqual([`${DEGRADED} /children/0/children/0/children/1`, `${DEGRADED} /children/0/title/1`])
    expect(losses(source)).toEqual([`${DEGRADED} /children/0/title/1`, `${DEGRADED} /children/0/children/0/children/1`])
  })

  it('of a list table that no extension claimed, in Markdown', () => {
    const document = parse('::: list-table "`<b>`{=html}"\n- - `<i>`{=html}\n  - b\n- - c\n  - d\n:::\n')
    expect(toMarkdown(document, { profile: 'article' }).diagnostics.filter(({ code }) => code === DEGRADED).map(({ path }) => path?.split('/')[3]))
      .toEqual(['children', 'title'])
  })
})

it('places the losses on the rows and cells of a converted list table', () => {
  const document = parse('`<b>`{=html}\n\n{header-cols=1}\n::: list-table\n- - a\n  - b\n- - c\n  - d\n:::\n', { extensions: listTable().extensions })
  expect(toMarkdown(document, { profile: 'article' }).diagnostics.map(({ code }) => code).filter((code) => code !== FALLBACK))
    .toEqual([DEGRADED, 'table-header-cell-demoted', 'table-header-cell-demoted'])
})

it('reads content that nests deeper than the call stack', () => {
  let nested: Inline = { type: 'text', value: 'x' }
  for (let depth = 0; depth < 5_000; depth++) nested = { type: 'span', children: [nested] }
  const read = render('::: details\n[*x*]{} `<b>`{=html}\n:::\n', withRenderer((node, host) => {
    const [block] = node.slots?.['body'] ?? []
    if (block?.type !== 'paragraph') throw new Error('expected a paragraph')
    return host.blocks([{ type: 'paragraph', children: [nested, ...block.children] }])
  }))
  expect(read).toContain('<strong>x</strong>')
})

describe('an empty raw block, which leaves nothing', () => {
  it('that is all of a list table cell', () => {
    const source = '::: list-table\n- - a\n  - ``` =html\n    ```\n- - c\n  - d\n:::\n'
    const found = losses(source, listTable())
    expect(found).toHaveLength(1)
    expect(found[0]).toMatch(new RegExp(`^${DEGRADED} /children/0/slots/`, 'u'))
  })

  it.each(['', 'a\n\n'])('in a tab behind %j', (before) => {
    const found = losses(`:::: tabs\n::: tab "One"\n${before}\`\`\` =html\n\`\`\`\n:::\n::::\n`, tabs())
    expect(found).toEqual([`${DEGRADED} /children/0/slots/tabs/0/slots/body/${before === '' ? 0 : 1}`])
  })
})

it('follows the order a renderer gave the content of a node it made', () => {
  const render = withRenderer((node, host) => {
    const [block] = structuredClone(node.slots?.['body'] ?? []) as Block[]
    if (block?.type !== 'paragraph') throw new Error('expected a paragraph')
    return host.blocks([{ ...block, children: [...block.children].reverse() }])
  })
  expect(losses('::: details\n![a](javascript:x) b `<i>`{=html}\n:::\n', render).map((loss) => loss.split(' ')[0]))
    .toEqual([DEGRADED, 'destination-denied'])
})

it('puts the loss of a node that a renderer made behind the content before it', () => {
  const render = withRenderer((_, host) => host.inlines([{ type: 'image', src: 'javascript:x', alt: 'x' }]))
  expect(losses('`<b>`{=html}\n\n::: details\nx\n:::\n', render).map((loss) => loss.split(' ')[0])).toEqual([DEGRADED, 'destination-denied'])
})

it('counts a list that two slots of an extension share once', () => {
  const box: ExtensionDefinition = { name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'inline', name: 'box' },
    transform: (claim) => claim.form !== 'inline' ? null : { type: 'inline_extension', name: 'test.box', version: '1',
      children: claim.node.children, fallback: claim.node.children } }
  const options: RenderOptions = { extensions: [box], profile: 'comment' }
  const html = withSnippetLimits({ derivedTextBytes: 6 }, () => render('{#h}\n# ABC\n\n:box[</#h>] </#h>\n', options))
  expect(html).toContain('ABC ABC')
  // Only the copy that is written reports, and it reports the overrun that the first reading of the list met.
  const found = withSnippetLimits({ derivedTextBytes: 0 }, () => losses('{#h}\n= ABC\n\n:box[</#h>]\n', options))
  expect(found).toEqual([
    `${DEGRADED} /children/0`, `${FALLBACK} /children/1/children/0`,
    'derived-text-budget /children/1/children/0/children/0', `${DEGRADED} /children/1/children/0/children/0`,
  ])
})

it('reports a node twice that stands twice in a list two slots share', () => {
  const raw: Inline = { type: 'raw_inline', format: 'html', value: '<b>' }
  const shared: Inline[] = [raw, { type: 'text', value: ' ' }, raw]
  const document: DocumentNode = {
    type: 'document', astVersion: '3.0', extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }],
    children: [{ type: 'paragraph', children: [{ type: 'inline_extension', name: 'x.y', version: '1', children: shared, fallback: shared }] }],
  }
  expect(renderWithDiagnostics(document, { profile: 'article' }).diagnostics.map(({ code }) => code)).toEqual([FALLBACK, DEGRADED, DEGRADED])
})

it('tells a copy from an equal node that the renderer returned itself', () => {
  const inside = (block: Block | undefined): Inline[] => block?.type === 'paragraph' ? block.children : []
  const source = '::: details\n`<b>`{=html}\n\n`<b>`{=html}\n:::\n'
  const at = (block: number): string => `${DEGRADED} /children/0/slots/body/${block}/children/0`
  const mixed = withRenderer((node, host) => {
    const body = (node.slots?.['body'] ?? []) as Block[]
    return fragment([host.inlines(inside(body[0])), host.inlines(structuredClone(inside(body[1])))])
  })
  expect(losses(source, mixed)).toEqual([at(0), at(1)])
})

it('keeps the losses of a nested fallback that a renderer returns beside a slot', () => {
  const mixed = withRenderer((node, host) => {
    const inner = node.slots?.['body']?.[0]
    return inner?.type === 'block_extension'
      ? fragment([host.inlines((inner.slots?.['title'] ?? []) as Inline[]), host.blocks(inner.fallback.slice(1))]) : text('')
  })
  const nested = (title: string): string => `:::: details "O"\n::: details "${title}"\n\`<b>\`{=html}\n:::\n::::\n`
  const body = `${DEGRADED} /children/0/slots/body/0/fallback/1/children/0`
  expect(losses(nested('I'), mixed)).toEqual([body])
  expect(losses(nested('I `<i>`{=html}'), mixed)).toEqual([`${DEGRADED} /children/0/slots/body/0/slots/title/1`, body])
  expect(() => render(nested('I'), { ...mixed, profile: 'article', strictLosses: true })).toThrow(DEGRADED)
})

it('puts the caption of a figure panel before its host in a text export', () => {
  const source = '::: figure\n> [a](javascript:x)\n^ C `<b>`{=html}\n:::\n'
  for (const run of [toPlainText, toAnsi]) {
    const paths = run(parse(source), { profile: 'article' }).diagnostics.map(({ code }) => code)
    expect(paths.indexOf(DEGRADED)).toBe(0)
  }
})

it('reports the budget of derived text beside the loss of the same reference', () => {
  const found = withSnippetLimits({ derivedTextBytes: 3 }, () => losses('{#h}\n= ABC\n\n</#h> </#h>\n', { profile: 'comment' }))
  expect(found.map((loss) => loss.split(' ')[0])).toEqual([DEGRADED, DEGRADED, 'derived-text-budget', DEGRADED])
})

it('charges and reports each occurrence of one node in a supplied tree', () => {
  const [heading, paragraph] = parse('{#h}\n= ABC\n\n</#h>\n').children
  if (paragraph?.type !== 'paragraph' || heading === undefined) throw new Error('expected a paragraph')
  const xref = paragraph.children[0]!
  const supplied = (...children: Inline[]): DocumentNode =>
    ({ type: 'document', astVersion: '3.0', children: [heading, { type: 'paragraph', children }] })
  const space: Inline = { type: 'text', value: ' ' }
  const output = (document: DocumentNode): [string, string[]] => withSnippetLimits({ derivedTextBytes: 3 }, () => {
    const { html, diagnostics } = renderWithDiagnostics(document, { profile: 'comment' })
    return [html, diagnostics.map(({ code }) => code)]
  })
  expect(output(supplied(xref, space, xref))).toEqual(output(supplied(xref, space, structuredClone(xref))))
})
