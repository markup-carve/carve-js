// carve#8836
import { describe, expect, it } from 'vitest'
import { listTable } from '../extensions/blocks/list-table.ts'
import { parse, parseWithDiagnostics } from '../src/api.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { decodeTree, encodeTree } from '../src/ast-json.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

const HEAD = '|  |  |\n| --- | --- |\n'
const TAIL = '\n[ref]: https://example.com\n\n= H\n'
const UNUSED = '\n[ref]: https://example.com\n'

const files: Record<string, string> = { m: 'x[^m]\n\n[^m]: = Q\n', b: '[x][ref]\n\n[ref]: /in\n', t: '::: list-table\n- - {{ b }}\n  - y\n:::\n' }

function trees(source: string) {
  return [listTable().extensions, []].map((extensions) => parse(source, {
    extensions, includes: ({ path }) => ({ id: path, text: files[path] ?? '' }),
  }))
}

describe('the references of a list table in the exports, with and without its extension', () => {
  it.each([
    ['a link and a cross-reference', '::: list-table\n- - p [site][ref]\n  - </#H>\n:::\n',
      `${HEAD}| p [site](https://example.com) | [H](#h) |\n\n# H\n`, '- - p site\n  - H\n\nH\n'],
    ['a caption with references and a label', '::: list-table "C [k][ref] </#H>" [Set]\n- - ![i][ref]\n  - x\n:::\n',
      `**Set**\n\n${HEAD}| ![i](https://example.com) | x |\n\nC [k](https://example.com) [H](#h)\n\n# H\n`,
      'C k H\n\nSet\n\n- - i\n  - x\n\nH\n'],
    ['a reference that only the caption makes', '::: list-table "C [k][ref]"\n- - a\n  - b\n:::\n',
      `${HEAD}| a | b |\n\nC [k](https://example.com)\n\n# H\n`, 'C k\n\n- - a\n  - b\n\nH\n'],
    ['a heading in a note that only the caption refers to', '::: list-table "C[^n]"\n- - </#X>\n  - </#c>\n:::\n\n[^n]: = X\n\n  {#c}\n  = Y\n',
      `${HEAD}| [X](#x) | [Y](#y) |\n\nC[^n]\n${UNUSED}\n# H\n\n[^n]: # X\n\n    # Y\n`, `C[n]\n\n- - X\n  - Y\n${UNUSED}\nH\n\n[^n]: X\n\nY\n`],
    ['references without a target', '::: list-table\n- - [no][gone]\n  - </#gone>\n:::\n',
      `${HEAD}| [no\\][gone\\] | </#gone> |\n${UNUSED}\n# H\n`, `- - [no][gone]\n  - </#gone>\n${UNUSED}\nH\n`],
    ['a caption and a nested list', '::: list-table\n- - > q\n    ^ See </#H>\n  - - </#H>\n:::\n',
      `${HEAD}| q See [H](#h) | [H](#h) |\n${UNUSED}\n# H\n`, undefined],
    ['a reference beside an include', '::: list-table\n- - </#H> [site][ref]\n  - {{ b }}\n:::\n',
      `${HEAD}| [H](#h) [site](https://example.com) | [x](/in) |\n\n# H\n`, '- - H site\n  - x\n\nH\n'],
    ['a heading in a note of an include in a cell', '::: list-table\n- - {{ m }}\n  - </#Q>\n:::\n',
      `${HEAD}| x[^m] | [Q](#q) |\n${UNUSED}\n# H\n\n[^m]: # Q\n`, `- - x[m]\n  - Q\n${UNUSED}\nH\n\n[^m]: Q\n`],
    ['a table in an included file', '{{ t }}\n', `${HEAD}| [x](/in) | y |\n${UNUSED}\n# H\n`, `- - x\n  - y\n${UNUSED}\nH\n`],
  ])('writes %s', (_, table, markdown, plain) => {
    const [claimed, core] = trees(table + TAIL)
    for (const tree of [claimed!, core!]) {
      expect(toMarkdown(tree).output).toBe(markdown)
      if (plain !== undefined) expect(toPlainText(tree).output).toBe(plain)
    }
    expect(toPlainText(claimed!).output).toBe(toPlainText(core!).output)
    expect(toAnsi(claimed!).output).toBe(toAnsi(core!).output)
  })

  it('expands an include in the fallback as in the rows, without an extension node', () => {
    files['n'] = '::: list-table\n- - deep\n:::\n'
    const [claimed] = trees('::: list-table\n- - {{ n }}\n:::\n')
    const table = claimed!.children[0]!
    expect(table.type).toBe('block_extension')
    const fallback = JSON.stringify(table.type === 'block_extension' ? table.fallback : [])
    expect(fallback).toContain('deep')
    expect(fallback).not.toContain('block_extension')
  })

  it('reports no finding of an included file again from the fallback', () => {
    files['d'] = '{{ e }}\n\n[r]: /1\n[r]: /2\n'
    files['e'] = '[q]: /1\n[q]: /2\n'
    const { diagnostics } = parseWithDiagnostics('::: list-table\n- - {{ d }}\n:::\n', {
      extensions: listTable().extensions, includes: ({ path }) => ({ id: path, text: files[path] ?? '' }),
    })
    expect(diagnostics).toEqual([])
  })

  it('reports what a profile takes from the caption', () => {
    const [claimed] = trees('::: list-table "`<b>`{=html} n[^c]"\n- - x\n:::\n\n[^c]: note\n')
    for (const write of [toPlainText, toAnsi]) {
      const { output, diagnostics } = write(claimed!, { profile: 'article' })
      expect(output).toContain('<b> n')
      expect(output).toContain('note')
      expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([['profile-construct-degraded', '/children/0/slots/caption/0']])
    }
  })

  it('keeps the heading ids of an edited tree beside a note of the caption', () => {
    const [claimed] = trees('= Alpha\n\n</#Alpha> </#X>\n\n::: list-table "C[^n]"\n- - a\n:::\n\n[^n]: = X\n')
    const heading = claimed!.children[0]!
    if (heading.type === 'heading') heading.children = [{ type: 'text', value: 'Beta' }]
    expect(toPlainText(claimed!).output).toContain('Beta\n\nBeta X\n')
  })

  it('gives the headings of a note that only the caption refers to the ids of the parse', () => {
    files['f'] = '::: list-table "C[^a]"\n- - </#X>\n:::\n\n[^a]: = X\n'
    for (const source of [`${files['f']}\n{#z}\n= Z\n`, '{{ f }}\n']) {
      for (const tree of trees(source)) {
        for (const input of [tree, decodeTree(encodeTree(tree))]) expect(toMarkdown(input).output).toContain('| [X](#x) |')
      }
    }
    const source = '::: list-table "C[^a]"\n- - </#x-y> </#X-Y>\n:::\n\n[^a]: = X Y\n'
    for (const [headingIds, cell] of [['lower', '[X Y](#x-y) </#X-Y>'], ['off', '</#x-y> </#X-Y>']] as const) {
      for (const extensions of [listTable().extensions, []]) {
        expect(toMarkdown(parse(source, { extensions, headingIds })).output).toContain(`| ${cell} |`)
      }
    }
  })

  it('shifts the headings of an include in a cell', () => {
    files['h'] = '= Inc\n'
    for (const tree of trees('::: list-table\n- - {{ h @shift:2 }}\n:::\n')) {
      expect(toMarkdown(tree).output).toBe('|  |\n| --- |\n| ### Inc |\n')
    }
  })

  it('shifts a list once that an extension gives as its children and as a slot', () => {
    const extensions: ExtensionDefinition[] = [{
      name: 'x.box', version: '1', props: {}, matcher: { form: 'div', name: 'box' },
      slots: { a: { kind: 'block', optional: true } },
      transform: (claim) => {
        const body = claim.form === 'div' ? claim.body : []
        return { type: 'block_extension', name: 'x.box', version: '1', children: body, slots: { a: body }, fallback: structuredClone(body) }
      },
    }]
    const tree = parse('::: box\n{{ h @shift:1 }}\n:::\n', { extensions, includes: () => ({ id: 'h', text: '= Inc\n' }) })
    expect(JSON.stringify(tree)).toContain('"level":2')
    expect(JSON.stringify(tree)).not.toContain('"level":3')
  })

  it('expands an abbreviation in a snippet copy in a cell', () => {
    const [claimed, core] = trees('::: list-table\n- - {{ $w }}\n:::\n\n*[HTML]: Hyper\n\n{$w}: ww HTML\n')
    expect(toMarkdown(claimed!).output).toContain('<abbr title="Hyper">HTML</abbr>')
    expect(toMarkdown(claimed!).output).toBe(toMarkdown(core!).output)
  })
})

it('escapes a bare URL in the label of a container in a cell', () => {
  const source = ':::: list-table\n- - ::: box [https://example.com]\n    x\n    :::\n::::\n'
  for (const extensions of [[], listTable().extensions]) {
    expect(toMarkdown(parse(source, { extensions })).output).toContain('| **https\\://example.com** x |')
  }
})
