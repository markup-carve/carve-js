import { describe, expect, it } from 'vitest'
import { format, formatWithDiagnostics, parse, parseWithLayout, treesEqual, write, writeWithDiagnostics } from '../public/index.ts'
import { ofType } from './support/nodes.ts'
import { writtenAs } from './support/written-as.ts'

describe('C2-W-088: restore authored inline content in source order (carve#8387)', () => {
  it.each([
    '::: warning "\\---->"\nx\n:::\n',
    '::: aside "\\====>"\nx\n:::\n',
    '::a[\\---->]\n',
    '::: |\n\\---->\n:::\n',
    '{$a}: \\---->\n',
    '> ::: |\n> x\n> \\====>\n> :::\n',
    '::: warning "\\---->"\n\\====>\n:::\n',
    '::: |\n\\---->\n\\====>\n:::\n',
  ])('restores %j without losing a node', source => {
    const { tree, layout } = parseWithLayout(source)
    for (const normalize of [false, true]) {
      const result = formatWithDiagnostics(source, { normalize })
      expect(result.diagnostics).toEqual([])
      expect(result.source).toBe(source)
      expect(treesEqual(parse(result.source), tree)).toBe(true)
      expect(format(result.source, { normalize })).toBe(result.source)
    }
    expect(write(tree, { layout })).toBe(source)
  })

  it('keeps canonical body spacing when only the title needs its source', () => {
    expect(format('::: warning "\\---->"\r\n|a|\r\n:::\r\n')).toBe('::: warning "\\---->"\n| a |\n:::\n')
  })
})

it('keeps canonical siblings when the failing leaves exceed the individual trial limit', () => {
  const stanza = '::: |\n' + '\\---->\n'.repeat(33) + ':::\n'
  const source = ':::: warning\n|a|\n\n' + stanza + '::::\n'
  expect(format(source)).toBe(source.replace('|a|', '| a |'))
})

it('restores a wide row while keeping canonical cell spacing', () => {
  const source = '|\\---->'.repeat(40) + '|\n'
  expect(format(source)).toBe('| \\----> '.repeat(40) + '|\n')
})

it('keeps the original field loss when a stanza line has no usable source', () => {
  const source = '::: |\n' + 'abc\n'.repeat(80) + 'x\r \n:::\n'
  const result = formatWithDiagnostics(source)
  expect(result.diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ['field-unspellable', '/children/0/children/80/children/0/value'],
  ])
})

it('reaches later repairs after a long run of unchanged leaves', () => {
  const source = '::: warning\n|a|\n\n\\---->\n\n' + 'ok\n\n'.repeat(32) + '``}\\`*`\\{%{*%}\n:::\n'
  expect(format(source)).toBe(source.replace('|a|', '| a |'))
})

it('does not use a disjoint cell range as one piece of authored text', () => {
  const source = '|\\---->'.repeat(40) + '|\n+' + ' *x* |'.repeat(40) + '\n'
  const result = formatWithDiagnostics(source)
  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(result.source), parse(source))).toBe(true)
  expect(format(result.source)).toBe(result.source)
})

it('uses a contiguous continuation cell without losing verbatim spaces in a sibling', () => {
  const block = '\n```\nx \n```\n:::\n'
  const source = '::: warning\n|x|\n+ |\\---->|\n\n' + block
  for (const normalize of [false, true]) {
    const expected = '::: warning\n| x | \\----> |\n' + (normalize ? '' : '+ | |\n') + block
    expect(format(source, { normalize })).toBe(expected)
    expect(format(expected, { normalize })).toBe(expected)
  }
})

it('leaves later attribute spacing canonical after skipping unchanged leaves', () => {
  const source = '::: warning\n|a|\n\n\\---->\n\n' + 'ok\n\n'.repeat(32) + '``}\\`*`\\{%{*%}\n\n*foo*{.a   .b}\n:::\n'
  expect(format(source)).toBe(source.replace('|a|', '| a |').replace('.a   .b', '.a .b'))
})

it.each(['x', '\\---->'])('keeps an independent atom loss while writing body %j', body => {
  const source = `::: warning "a ... b *foo*{.a   .b}"\n${body}\n:::\n`
  const { tree, layout } = parseWithLayout(source)
  const title = ofType(tree.children[0], 'admonition').title
  ofType(title?.[1], 'smart_punctuation').lang = 'de'
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe(source.replace('.a   .b', '.a .b'))
  expect(result.diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ['field-unspellable', '/children/0/title/1/lang'],
  ])
})

it('keeps verified titles and stanza lines canonical during a later paragraph repair', () => {
  const source = ':::: warning "*foo*{.a   .b}"\n|a|\n\n\\---->\n\n::: |\n' + '\\!\n'.repeat(33) + ':::\n\n``}\\`*`\\{%{*%}\n::::\n'
  expect(format(source)).toBe(source.replace('.a   .b', '.a .b').replace('|a|', '| a |').replaceAll('\\!', '!'))
})

it.each(['| a |\n^ X\n', '::: |\nX\n:::\n', '{$a}: X\n'])('writes the terminal hard break without padding in %j', host => {
  const source = host.replace('X', '\\---->\\ ')
  const expected = host.replace('X', '\\---->\\')
  expect(format(source)).toBe(expected)
  expect(treesEqual(parse(expected), parse(source))).toBe(true)
  expect(format(expected)).toBe(expected)
})

it.each(['::: warning "X"\nx\n:::\n', '::a[X]\n'])('separates a terminal break from a closing delimiter in %j', host => {
  for (const text of ['x', '\\---->']) {
    const source = host.replace('X', text + '\\ ')
    expect(format(source)).toBe(source)
    expect(format(source, { normalize: true })).toBe(source)
  }
})

it('recovers the punctuation when its field warning masks a structural loss on the same node', () => {
  const { tree, layout } = parseWithLayout('\\---->\n')
  const paragraph = ofType(tree.children[0], 'paragraph')
  ofType(paragraph.children[1], 'smart_punctuation').lang = 'de'
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe('\\---->\n')
  expect(result.diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/1/lang'])
})

it('reports attributes on an original break after repairing its provisional space', () => {
  const { tree, layout } = parseWithLayout('{$a}: abc\\ \n')
  const snippet = ofType(tree.children[0], 'snippet_definition')
  ofType(snippet.children[1], 'hard_break').lang = 'de'
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe('{$a}: abc\\\n')
  expect(result.diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/1/lang'])
})

it.each(['::: warning "X"\nx\n:::\n', '::a[X]\n'])('inserts a separator when the range excludes a tab in %j', host => {
  expect(format(host.replace('X', 'x\\\t'))).toBe(host.replace('X', 'x\\ '))
})

it('tries kind rescue for edited text when an independent warning remains', () => {
  const { tree, layout } = parseWithLayout('... old\n')
  const paragraph = ofType(tree.children[0], 'paragraph')
  ofType(paragraph.children[0], 'smart_punctuation').lang = 'de'
  ofType(paragraph.children[1], 'text').value = ' ^[[^+-]'
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toEqual(writtenAs('... ^\\[\\[^\\+-]\n'))
  expect(result.diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/lang'])
})

it('leaves a matching edited title intact when a body atom also has an attribute loss', () => {
  const { tree, layout } = parseWithLayout('::: warning "a ... b"\n\\---->\n:::\n')
  const host = ofType(tree.children[0], 'admonition')
  ofType(host.title?.[0], 'text').value = 'changed '
  ofType(host.title?.[1], 'smart_punctuation').lang = 'de'
  ofType(ofType(host.children[0], 'paragraph').children[1], 'smart_punctuation').lang = 'de'
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe('::: warning "changed ... b"\n\\---->\n:::\n')
  expect(result.diagnostics.map(({ path }) => path)).toEqual(['/children/0/title/1/lang', '/children/0/children/0/children/1/lang'])
})

it('does not report attributes that the block comment writer emitted', () => {
  const source = '::: warning\n{.foo}\n%%%\nhello\n%%%\n\n\\---->\n:::\n'
  expect(format(source)).toBe(source)
})

it('does not confuse a shifted arrow with an identical missing one', () => {
  const { tree, layout } = parseWithLayout('\\----> --->\n')
  const paragraph = ofType(tree.children[0], 'paragraph')
  ofType(paragraph.children[1], 'smart_punctuation').lang = 'de'
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe('\\----> --->\n')
  expect(result.diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/1/lang'])
})

it.each([
  '```demo\nx\n```\n^ \\---->\n',
  '::: warning\n```demo\nx\n```\n\n\\---->\n:::\n',
])('ignores regenerated slots when checking repaired captions and siblings in %j', source => {
  const result = formatWithDiagnostics(source, {
    extensions: [{
      name: 'demo.fence', version: '1', matcher: { form: 'fence', name: 'demo' }, props: {},
      slots: { note: { kind: 'inline' } },
      transform: claim => claim.form !== 'fence' ? null : {
        type: 'block_extension', name: 'demo.fence', version: '1', children: [], fallback: [claim.node],
        slots: { note: [{ type: 'strong', children: [
          { type: 'smart_punctuation', kind: 'ellipsis', source: '...', glyph: '…', lang: 'de' },
        ] }] },
      },
    }],
  })
  expect(result.diagnostics).toEqual([])
  expect(result.source).toBe(source)
})

it.each(['\\^', '\\ '])('skips unchanged emitted cells before later repairs with %j', cell => {
  const row = '|' + (cell + '|').repeat(35)
  const source = '::: warning\n|a|\n\n\\---->\n\n' + row + '\n\n``}\\`*`\\{%{*%}\n:::\n'
  const canonical = '| ' + (cell + ' | ').repeat(35).trimEnd()
  expect(format(source)).toBe(source.replace('|a|', '| a |').replace(row, canonical))
})

it.each(['::a[\\---->\r]\n', '::: warning "\\---->\r"\nx\n:::\n'])(
  'keeps a carriage return before a slot delimiter in %j', source => {
    expect(format(source)).toBe(source)
  },
)

it.each(['| a |\n^ ', '{$a}: '])('trims the restored final line comment after %j', prefix => {
  expect(format(prefix + '\\----> %% hi \t \n')).toBe(prefix + '\\----> %% hi\n')
})

it('separates the losses of a shared attributed atom at different positions', () => {
  const source = '::: warning\n\\---->\n\nx --->\n:::\n'
  const { tree, layout } = parseWithLayout(source)
  const host = ofType(tree.children[0], 'admonition')
  const arrow = ofType(ofType(host.children[0], 'paragraph').children[1], 'smart_punctuation')
  arrow.lang = 'de'
  ofType(host.children[1], 'paragraph').children[1] = arrow
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe(source)
  expect(result.diagnostics.map(({ path }) => path)).toEqual([
    '/children/0/children/0/children/1/lang',
    '/children/0/children/1/children/1/lang',
  ])
})

it('limits a terminal title break repair to the title before a later body loss', () => {
  const source = '::: warning "x\\ "\n::a[*foo*{.a   .b}]\n\n\\====>\n:::\n'
  for (const normalize of [false, true]) {
    expect(format(source, { normalize })).toBe(source.replace('.a   .b', '.a .b'))
  }
})

it.each(['::: warning "X"\nx\n:::\n', '::a[X]\n'])('separates a final comment backslash in %j', host => {
  for (const prefix of ['a', '\\---->']) {
    for (const count of [1, 2, 3]) {
      const text = prefix + ' %% x' + '\\'.repeat(count)
      expect(format(host.replace('X', text + ' '))).toBe(host.replace('X', text + (count % 2 ? ' ' : '')))
    }
  }
})

it('recovers a sibling when an independent language warning is the only diagnostic', () => {
  const source = '::: warning\n{\\----> \\"\n\n...\n:::\n'
  const { tree, layout } = parseWithLayout(source)
  const host = ofType(tree.children[0], 'admonition')
  ofType(ofType(host.children[1], 'paragraph').children[0], 'smart_punctuation').lang = 'de'
  const result = writeWithDiagnostics(tree, { layout })
  expect(treesEqual(parse(result.source), parse(source))).toBe(true)
  expect(result.diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/1/children/0/lang'])
})

it('recovers unreported stanza content without restoring the surrounding table spacing', () => {
  const source = ':::: warning\n::: |\n\\---->\n``a[\\`a]()a`\n:::\n\n|a|\n::::\n'
  for (const normalize of [false, true]) {
    expect(format(source, { normalize })).toBe(source.replace('|a|', '| a |'))
  }
})

it('compares edited adjacent text as one sequence while recovering the body', () => {
  const source = '::: warning "abc ..."\n\\---->\n:::\n'
  const { tree, layout } = parseWithLayout(source)
  const title = ofType(tree.children[0], 'admonition').title
  const text = ofType(title?.[0], 'text')
  text.value = 'new'
  title?.splice(1, 0, { ...text, value: ' title ' })
  const result = writeWithDiagnostics(tree, { layout })
  expect(result.source).toBe(source.replace('abc', 'new title'))
  expect(result.diagnostics).toEqual([])
})

it('trims a line comment ending in a backslash before a soft break in a restored caption', () => {
  expect(format('|a|\n^ \\----> %% x\\   \n  b\n')).toBe('| a |\n^ \\----> %% x\\\n  b\n')
})

it('compares edited captions when a claimed fence reads back in its core form', () => {
  const source = '::: warning\n```demo\nx\n```\n^ old\n\n\\---->\n:::\n'
  const { tree, layout } = parseWithLayout(source, {
    extensions: [{
      name: 'demo.fence', version: '1', matcher: { form: 'fence', name: 'demo' }, props: {}, slots: {},
      transform: claim => claim.form !== 'fence' ? null : {
        type: 'block_extension', name: 'demo.fence', version: '1', children: [], fallback: [claim.node],
      },
    }],
  })
  const host = ofType(tree.children[0], 'admonition')
  const extension = ofType(host.children[0], 'block_extension')
  const caption = ofType(extension.fallback[0], 'code_block').caption
  ofType(ofType(caption?.children[0], 'paragraph').children[0], 'text').value = 'changed'
  expect(write(tree, { layout })).toBe(source.replace('old', 'changed'))
})
