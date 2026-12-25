import { readFileSync } from 'node:fs'
import { TAG, OPENER, BEFORE_ATTRS } from '../src/write-lint-patterns.ts'
import { describe, expect, it } from 'vitest'
import { mermaid } from '../src/extensions/standard/fenced-render.ts'
import { parseWithLayout } from '../src/api.ts'
import { CLAUSE_CASES } from '../scripts/corpus.ts'
import { decodeTree, format, lint, parse, render, wikiExtension, write } from '../src/index.ts'
import { nodeAt, writeTreeWithStats } from '../src/write.ts'
import { checkWriter } from './support/writer-checks.ts'
import { documentOf } from './support/tree.ts'
import { writtenAs } from './support/written-as.ts'

function bracketRun(n: number): string {
  return '\\' + '['.repeat(199) + '\\['.repeat(n + 1) + 'x \\[[t](/v)]|\n\\| x |' +
    '\\' + '['.repeat(200) + '\\['.repeat(n) + 'a\n'
}

describe('C2-W-146 escapes reported text starts (carve#8355)', () => {
  it.each([
    ['\\<u\\>', '\\<u>'],
    ['\\*2024', '\\*2024'],
    ['\\~\\{v\\}', '\\~{v}'],
    ['\\{v\\}\\%%', '\\{v}%%'],
    ['- \\|..\\%%', '- \\|..%%'],
    ['> - 🚀 <i> and </i>', '> - 🚀 \\<i> and \\</i>'],
    ['= <name>', '= \\<name>'],
    ['x\n| abc', 'x\n\\| abc'],
    ['~~~js\nx\n~~~', '\\~~~js\nx\n~~~'],
    [':::"T"', '\\:::"T"'],
    [':::[x]', '\\:::[x]'],
    ['abc /u\n[here](/u)', 'abc \\/u\n[here](/u)'],
    ['{.j}\n*one', '{.j}\n\\*one'],
    ['> {.j}\n> *one', '> {.j}\n> \\*one'],
    ['- {.j}\n  /word more', '- {.j}\n  \\/word more'],
    ['Use /unfinished phrase', 'Use \\/unfinished phrase'],
    ['*one *two', '*one \\*two'],
    ['_word_ <b> ~{v}', '\\_word_ \\<b> \\~{v}'],
    ['%% carve-lint-disable-next-line bare-html-tag\n<u>', '%% carve-lint-disable-next-line bare-html-tag\n\\<u>'],
  ])('writes %j with no warning and reads it back', (input, expected) => {
    const source = expected + '\n'
    expect(format(input)).toBe(source)
    expect(write(parse(input))).toBe(source)
    expect(format(source)).toBe(source)
    expect(render(source)).toBe(render(input))
    expect(lint(source).filter(entry => entry.severity === 'warning')).toEqual([])
  })

  it.each([
    '*a * b*{.c}', '/a / b/{.c}', '*word* and /italic/', '2 * 3 and 4 / 2', 'Use /tmp',
    'a <!<foo>', 'a <!-<foo>', '<!-- <i> -->', '[y <z>][] <x>', '*one [a *3][]',
    'a | b', '|', 'x < y > z', 'See <https://example.org>', '`<i>`', '[x](/url "<u>")',
    '| x |\n^ <u>', '| x |\n^ *unfinished', '%% <i>', '::: |\n<u>\n:::', 'x ~~~x',
  ])('keeps syntax, opaque content and ordinary prose in %j', input => {
    expect(format(input)).toBe(input + '\n')
  })

  it('finds text across adjacent leaves, even after multibyte content and an earlier escape', () => {
    const tree = documentOf({ type: 'paragraph', children: [
      { type: 'text', value: 'é <i> ' }, { type: 'text', value: '' },
      { type: 'text', value: '~' }, { type: 'text', value: '{v} <b>' },
    ] })
    for (const path of ['plan', 'repair'] as const) {
      expect(writeTreeWithStats(tree, undefined, path).output.source).toBe('é \\<i> \\~{v} \\<b>\n')
    }
  })

  it('checks long tag sequences without consuming a repair round per tag', () => {
    const tags = '<i>'.repeat(100)
    expect(format(tags)).toBe('\\<i>'.repeat(100) + '\n')
    expect(lint(tags).filter(entry => entry.code === 'bare-html-tag')).toHaveLength(1)
  })

  it('finds earlier text runs exposed by a later escape without crossing a blocking mark', () => {
    const input = '[link](x) *3 '.repeat(80).trimEnd()
    expect(format(input)).toBe(input.replaceAll('*', '\\*') + '\n')
    expect(format('*x [a](u) *one *two')).toBe('*x [a](u) *one \\*two\n')
  })

  it('rolls back the round if escaping the brace would form a tag', () => {
    const input = '{#z} text\n'
    expect(render('\\{#z} text')).not.toBe(render(input))
    expect(format(input)).toBe(input)
  })

  it('aligns the cells using the escaped width', () => {
    const aligned = '| \\<i> |\n| abc  |\n'
    expect(format('| <i> |\n| abc |', { alignTables: true })).toBe(aligned)
    expect(format(aligned, { alignTables: true })).toBe(aligned)
  })
})

// These are planned as text, but C2-W-146 now requires a lint readback before the writer can accept them.
describe('C2-W-146 pipe lines', () => {
  it.each([
    ['C2-B-166: a pipe line without a closing pipe is text', 'a\n| b\n'],
    ['C2-B-167: a quote behind the last brace of a pipe line decides no row attribute', 'a\n| a |{*=}\'\n'],
    ['C2-B-167: a quote behind a row attribute after one space', 'a\n| a | {=\'\n'],
    ['C2-B-167: a quote glued behind a row attribute', '| a |{.c}\'\n'],
  ])('%s', (_, source) => {
    const { tree, layout } = parseWithLayout(source, { extensions: [] })
    const result = writeTreeWithStats(tree, { layout }, 'plan', false)
    expect(result.output.source).toBe(source.replace('|', '\\|'))
    expect(result.stats.repaired).toBe(1)
    expect(result.stats.parses).toBeGreaterThan(0)
    expect(writeTreeWithStats(tree, { layout }, 'both', false).stats.differences).toEqual([])
  })
})

// Pin the ruled bytes while the engine's spec snapshot still expects bare marks.
it.each([
  ['CC-1662', 'é- [a]: /u\n:  >=\n](u)# ^}:x *é=}---2) \\---$\nb\n', 'é- [a]: \\/u\n:  >=\n](u)# ^}:x *é=}---2) \\---$\nb\n'],
  ['CC-2745', '{*a *"x"*}\n~s~\n[r]: /i.png\n', '{*a *"x"*}\n\\~s~\n[r]: \\/i.png\n'],
  ['CC-3313', '- \\[a]: /u\n  \\::::\n  [^1]: x\n  v\n', '- [a]: \\/u\n  \\::::\n  [^1]: x\n  v\n'],
  ['CC-3502', 'x\n\\:::\n\\{.c\n', 'x\n\\:::\n\\{.c\n'],
])('C2-W-146 corrects the text escape in %s', (_, input, expected) => {
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(render(expected)).toBe(render(input))
})

describe('C2-W-146 group boundaries and source positions', () => {
  it.each([
    ['| <i> |\n+ b |\n| <b> |', '| \\<i> |\n+ b |\n| \\<b> |'],
    ['<<!--x <i> -->', '<<!--x \\<i> -->'],
    ['<span x=`<`>', '\\<span x=`<`>'],
  ])('locates the reported text mark in %j', (input, expected) => {
    expect(format(input)).toBe(expected + '\n')
    expect(format(expected)).toBe(expected + '\n')
    expect(render(input)).toBe(render(expected))
    expect(lint(expected).map(d => d.code)).not.toContain('bare-html-tag')
  })

  it('rolls pair and text requests back together on unchecked writes', () => {
    const tree = parse('{#z} _word_')
    expect(write(tree, { check: false })).toBe(write(tree))
    expect(write(tree)).toBe('{#z} _word_\n')
  })

  it.each(['[x](/url "<u>")', '%% carve-lint-disable-next-line bare-html-tag\n<u>', '{#z} text\n\n<u>'])(
    'the independent procedure treats %j like the writer', input => {
      expect(checkWriter(input)).toBeNull()
    })
})

describe('C2-W-146 applies a round to writable occurrences only', () => {
  it('stops when keeping a collapsed reference prevents the requested escape', () => {
    const tree = parse('[a *3][] <b> ' + 'z'.repeat(8300))
    const result = writeTreeWithStats(tree, undefined)
    expect(result.stats.parses).toBeLessThan(8)
    expect(result.output.source).toContain('[a *3][] \\<b>')
  })

  it('does not expose a later tag behind a finding in a title', () => {
    const source = '[x](/url "<u>") <b>\n'
    expect(format(source)).toBe(source)
  })

  it('also restores the caret when an unchecked text round changes the tree', () => {
    const source = '{#z} text\n^ cap\n'
    const tree = parse(source)
    expect(write(tree)).toBe(source)
    expect(write(tree, { check: false })).toBe(source)
  })

  it('keeps the first use of a shared text value bare', () => {
    const text = { type: 'text', value: '*one' } as const
    const tree = documentOf({ type: 'paragraph', children: [text, { type: 'text', value: ' ' }, text] })
    expect(write(tree)).toBe('*one \\*one\n')
  })
})

it('keeps the C2-W-146 text patterns in sync with the lint model', () => {
  const model = ['lint-model.json', 'lint-model-ahead.json']
    .map(file => readFileSync(new URL(`../data/${file}`, import.meta.url), 'utf8')).join('')
  for (const pattern of [TAG, OPENER, BEFORE_ATTRS]) {
    expect(model.includes(JSON.stringify(pattern.source.replaceAll('\\/', '/')))).toBe(true)
  }
})

it('preserves long internal whitespace before a reported mark', () => {
  const prefix = 'a' + ' '.repeat(32768)
  expect(format(prefix + '<b>')).toBe(prefix + '\\<b>\n')
})

// Exact checks on the supplied trees, which the corpus compares with C2-W-088's leeway for backslashes.
it.each([
  ['CC-2632', '{_*a*{t=_} b/\\{t=c_}} b\\/{t=c_}\n'],
  ['CC-3095', bracketRun(2)],
  ['CC-3105', '\\{k=\\"\\{"} {q=\\"\\{"}\n'],
  ['CC-3441', '/\\_a_\\{t=“/”{.c} b\\*{t=c/}\n/\\_a_\\{t=“/”{.c} b\\*{t=c/}\n'],
] as const)('C2-W-146 on the supplied tree of %s', (id, expected) => {
  const entry = CLAUSE_CASES.find(row => row.id === id)
  if (entry === undefined || !('tree' in entry)) throw new Error(id)
  expect(write(decodeTree(JSON.stringify(entry.tree)))).toEqual(writtenAs(expected))
  expect(format(expected)).toBe(expected)
})

describe('C2-W-146 only batches escapes that expose the next warning', () => {
  it.each([
    ['*_x_ [x](a) *b', '*\\_x_ [x](a) \\*b'],
    ['/_x_ [x](a) /b x', '/\\_x_ [x](a) \\/b x'],
    ['[x](u "<a y") <b> <c>', '[x](u "<a y") \\<b> <c>'],
    ['<a '.repeat(100) + '<b>', '\\<a '.repeat(100) + '\\<b>'],
  ])('keeps the fixed point of %j', (input, expected) => {
    expect(format(input)).toBe(expected + '\n')
    expect(format(expected)).toBe(expected + '\n')
    expect(render(input)).toBe(render(expected))
  })

  it.each(['[a *3][] <b>', '[a <u>][] <x>', '*one [a *3][]'])(
    'the independent procedure also protects the key in %j', input => {
      expect(checkWriter(input)).toBeNull()
    })

  it('settles text outside a full reference before restoring its sidecar spelling', () => {
    const input = '[a <u>][id] <x>'
    expect(format(input)).toBe('[a <u>][id] \\<x>\n')
    expect(write(parse(input))).toBe('[a \\<u>][id] \\<x>\n')
    expect(render(format(input))).toBe(render(input))
  })
})

describe('C2-W-146 rechecks the written group between rounds', () => {
  it.each([
    ['x\n{a=**x**}', 'x\n\\{a=\\*\\*x**}'],
    ['<a> <b>\n{#z}{k=<i>}', '\\<a> <b>\n{#z}{k=\\<i>}'],
  ])('keeps only rounds that read back for %j', (input, expected) => {
    expect(format(input)).toBe(expected + '\n')
    expect(format(expected)).toBe(expected + '\n')
    expect(checkWriter(input)).toBeNull()
  })

  it.each(['[x ~{v}][] ', 'x\n{k=/foo}\n'])('keeps the readback budget after %j', prefix => {
    const text = '[link](x) *3 '.repeat(80).trimEnd()
    const result = writeTreeWithStats(parse(prefix + text), undefined)
    expect(result.output.source).toBe(prefix + text.replaceAll('*', '\\*') + '\n')
    expect(result.stats.parses).toBeLessThan(8)
  })
})

describe('C2-W-146 applies successful prefixes and visits all title and caption slots', () => {
  it.each([1, 80])('keeps %i tags before an opaque quoted value', count => {
    const suffix = ' {k="<i>"}'
    const source = '<a>'.repeat(count) + suffix
    const expected = '\\<a>'.repeat(count) + suffix + '\n'
    expect(format(source)).toBe(expected)
    expect(format(expected)).toBe(expected)
    expect(render(expected)).toBe(render(source))
    if (count === 1) expect(checkWriter(source)).toBeNull()
  })

  it('keeps the collapsed reference key in a caption while batching cell tags', () => {
    const source = '| ' + '<b>'.repeat(80) + ' |\n^ [a ~{v}][]\n'
    const result = writeTreeWithStats(parse(source), undefined)
    expect(result.output.source).toBe(source.replaceAll('<', '\\<'))
    expect(result.stats.parses).toBeLessThan(8)
  })

  it.each(['~{v}', '\\~{v}', 'x ~{v} _{z}'])('spells text escapes in the fence title %j', title => {
    const source = '``` "' + title + '"\ncode\n```\n'
    const expected = source.replace(/\\?([~_])\{/g, '\\$1{')
    expect(format(source)).toBe(expected)
    expect(format(expected)).toBe(expected)
    expect(render(expected)).toBe(render(source))
    expect(checkWriter(source)).toBeNull()
  })
})

describe('C2-W-146 determines rounds from the complete source', () => {
  it('batches adjacent equals signs when there is no highlight opener', () => {
    const source = 'x=<i> '.repeat(80).trim()
    const result = writeTreeWithStats(parse(source), undefined)
    expect(result.output.source).toBe(source.replaceAll('<', '\\<') + '\n')
    expect(result.stats.parses).toBeLessThan(8)
  })

  it.each([
    [':::+1:', '\\:::+1:'],
    ['x {k="=test"} x=<a> <b>', 'x {k="=test"} x=\\<a> <b>'],
    ['*a\n[y](u) *x <b> {k="<i>"}', '\\*a\n[y](u) \\*x \\<b> {k="<i>"}'],
  ])('preserves simultaneous warnings and dependencies in %j', (input, expected) => {
    expect(format(input)).toBe(expected + '\n')
    expect(write(parse(input))).toBe(expected + '\n')
    expect(format(expected)).toBe(expected + '\n')
    expect(render(input)).toBe(render(expected))
    expect(checkWriter(input)).toBeNull()
  })
})

describe('C2-W-146 keeps later text aligned after a claimed extension', () => {
  it.each([':wiki[Page|label]', 'a :wiki[P|x] :wiki[Q|y]', '*:wiki[Page|label]*'])('writes the tag after %s', prefix => {
    const source = prefix + ' <b>'
    const options = { extensions: [wikiExtension] }
    const expected = prefix + ' \\<b>\n'
    expect(write(parse(source, options))).toBe(expected)
    expect(format(source, options)).toBe(expected)
    expect(format(expected, options)).toBe(expected)
  })

  it('retains the failed upper bound while committing successful prefixes', () => {
    const tail = ' {k="<i>"} ' + '<b>'.repeat(1533)
    const source = '<a>'.repeat(205) + tail
    const result = writeTreeWithStats(parse(source), undefined)
    expect(result.output.source).toBe('\\<a>'.repeat(205) + tail + '\n')
    expect(result.stats.parses).toBeLessThan(40)
  })
})

describe('C2-W-146 reads text and pair requests together', () => {
  it('settles a chain of tags exposing highlight pairs in one readback', () => {
    const source = '=<i>foo= '.repeat(80).trim()
    const result = writeTreeWithStats(parse(source), undefined)
    const expected = '\\=\\<i>foo= '.repeat(80).trim() + '\n'
    expect(result.output.source).toBe(expected)
    expect(format(expected)).toBe(expected)
    expect(render(source)).toBe(render(expected))
    expect(result.stats.parses).toBeLessThan(8)
  })

  it.each([
    ['**{v}x**', '\\*\\*{v}x**'],
    ['~{v} _x_', '\\~{v} \\_x_'],
    ['a \\" **bold**', 'a \\" **bold**'],
  ])('requests all positioned title marks of %j together', (title, escaped) => {
    const source = '``` "' + title + '"\ncode\n```\n'
    const expected = source.replace(title, escaped)
    expect(format(source)).toBe(expected)
    expect(format(expected)).toBe(expected)
    expect(render(source)).toBe(render(expected))
    expect(checkWriter(source)).toBeNull()
  })
})

describe('C2-W-146 schedules highlight requests after the tag that exposes them', () => {
  it.each([
    ['=x=<a>.=<b>.=y=', '\\=x=\\<a>.\\=\\<b>.\\=y='],
    ['<a> =<b>foo= {k="<i>"} <b>', '\\<a> =\\<b>foo= {k="<i>"} <b>'],
  ])('preserves intermediate pair decisions for %j', (input, expected) => {
    expect(format(input)).toBe(expected + '\n')
    expect(format(expected)).toBe(expected + '\n')
    expect(checkWriter(input)).toBeNull()
  })

  it('settles openers sharing a closer without one parse per opener', () => {
    const input = '=<a> '.repeat(80) + 'x=<b>'
    const result = writeTreeWithStats(parse(input), undefined)
    expect(result.output.source).toBe('\\=\\<a> '.repeat(80) + 'x=\\<b>\n')
    expect(result.stats.parses).toBeLessThan(8)
    expect(render(input)).toBe(render(result.output.source))
  })
})

it('uses the same escaped title with and without a fence extension', () => {
  const options = { extensions: mermaid().extensions }
  const input = '```mermaid "**{v}x**"\nx\n```\n'
  const expected = '```mermaid "\\*\\*{v}x**"\nx\n```\n'
  expect(format(input, options)).toBe(expected)
  expect(write(parse(input, options))).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it('batches exposed highlights after an existing pair', () => {
  const source = '_x_ ' + '=<i>foo= '.repeat(80).trim()
  const result = writeTreeWithStats(parse(source), undefined)
  expect(result.output.source).toBe('\\_x_ ' + '\\=\\<i>foo= '.repeat(80).trim() + '\n')
  expect(result.stats.parses).toBeLessThan(12)
})

it('preserves the autolink angle next to a highlight closer', () => {
  const source = '=<a>x=<https://example.com>'
  expect(format(source)).toBe('=\\<a>x=<https://example.com>\n')
  expect(checkWriter(source)).toBeNull()
})

it('rolls back title requests together with the surrounding group for a claimed fence', () => {
  const options = { extensions: mermaid().extensions }
  for (const title of ['**bold**', '~{v}']) {
    const input = '- ```mermaid "' + title + '"\n  x\n  ```\n- {#z} text\n'
    expect(format(input, options)).toBe(input)
    expect(write(parse(input, options))).toBe(input)
    expect(format(input)).toBe(input)
  }
})

it('uses only matching fallback text for a claimed fence title', () => {
  const input = '```mermaid "hello"\n**x**\n```\n'
  const tree = parse(input, { extensions: mermaid().extensions })
  const block = tree.children[0]
  if (block?.type !== 'block_extension' || block.fallback[0]?.type !== 'code_block') throw new Error('expected a claimed fence')
  block.fallback[0].title = [{ type: 'text', value: '**bold**' }]
  expect(write(tree)).toBe(input)
})

it('commits the safe prefix before a later opener invalidates an attribute line', () => {
  const input = 'x\n{k=(*3}\na ' + '[x](u) *x '.repeat(80).trim()
  const result = writeTreeWithStats(parse(input), undefined)
  expect(result.output.source).toBe(input.replaceAll('*', '\\*').replace('{', '\\{') + '\n')
  expect(result.stats.parses).toBeLessThan(12)
})

it('rolls back a tag with a brace exposed by a highlight', () => {
  const input = '<a> x=<b>\n{#z}{k=.=x=}'
  expect(format(input)).toBe('\\<a> x=<b>\n{#z}{k=.\\=x=}\n')
  expect(checkWriter(input)).toBeNull()
})

it('batches successive attribute braces exposed by later openers', () => {
  const input = 'x\n' + '{k=(*3}\n[y](u)\n'.repeat(65)
  const result = writeTreeWithStats(parse(input), undefined)
  expect(result.output.source).toBe('x\n' + '\\{k=(\\*3}\n[y](u)\n'.repeat(65))
  expect(result.stats.parses).toBeLessThan(12)
})

it('does not use a verbatim body to schedule another title round', () => {
  const source = '``` "=a =b= <i>"\n=<\n```\n'
  expect(format(source)).toBe(source.replace('=a', '\\=a'))
  expect(checkWriter(source)).toBeNull()
})

it('keeps following text aligned when the claimed title has another spelling', () => {
  const input = '- ```mermaid "hello"\n  x\n  ```\n- <i>\n'
  const tree = parse(input, { extensions: mermaid().extensions })
  const list = tree.children[0]
  const block = list?.type === 'list' ? list.children[0]?.children[0] : undefined
  if (block?.type !== 'block_extension' || block.fallback[0]?.type !== 'code_block') throw new Error('expected a claimed fence')
  block.fallback[0].title = [{ type: 'text', value: '**bold**' }]
  expect(write(tree)).toBe(input.replace('<i>', '\\<i>'))
})

it.each(['_', '~', '=', '~~'])('settles a shared %s closer alongside a longer tag run', mark => {
  const prefix = '`~~~ /_` '
  const input = prefix + (mark + 'a ').repeat(64) + 'end' + mark + ' ' + '<b>'.repeat(80)
  const result = writeTreeWithStats(parse(input), undefined)
  expect(result.output.source).toBe(prefix + ('\\' + mark.split('').join('\\') + 'a ').repeat(64) + 'end' + mark + ' ' + '\\<b>'.repeat(80) + '\n')
  expect(result.stats.parses).toBeLessThan(12)
  expect(checkWriter(input)).toBeNull()
})

it.each([
  ['{==<i>foo= bar=}', '{==\\<i>foo= bar=}'],
  ['<i> {k="_a __"} _ok_', '\\<i> {k="_a __"} \\_ok_'],
  ['=<i>foo=𐐀', '=\\<i>foo=𐐀'],
  ['𐐀=<i>foo=', '𐐀=\\<i>foo='],
])('respects the source characters around a newly exposed pair in %s', (input, expected) => {
  expect(format(input)).toBe(expected + '\n')
  expect(format(expected)).toBe(expected + '\n')
  expect(checkWriter(input)).toBeNull()
})

it('keeps normalized full reference labels out of the sidecar comparison', () => {
  const input = '[a \n<i>][id]\n'
  expect(format(input)).toBe('[a\n<i>][id]\n')
  expect(checkWriter(input)).toBeNull()
})

it('rolls back a tag with an attribute brace exposed by an underline', () => {
  const input = '<a> <b>\n{#z}{._x_}'
  expect(format(input)).toBe('\\<a> <b>\n{#z}{.\\_x_}\n')
  expect(checkWriter(input)).toBeNull()
})

it('preserves the loose pair scan inside a run of adjacent tildes', () => {
  const input = 'x ~~~~ ~~b~~ ~~a~~'
  expect(format(input)).toBe('x ~~~~ ~~b~~ \\~\\~a~~\n')
  expect(checkWriter(input)).toBeNull()
})

it('settles independent tags alongside competing single and double tilde pairs', () => {
  const input = '~a '.repeat(64) + 'end~ ' + '~~a '.repeat(64) + 'end~~ ' + '<i>'.repeat(65)
  const expected = '\\~a '.repeat(64) + 'end~ ' + '\\~\\~a '.repeat(64) + 'end~~ ' + '\\<i>'.repeat(65) + '\n'
  expect(format(input)).toBe(expected)
  expect(write(parse(input))).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(checkWriter(input)).toBeNull()
})

it.each([
  ['<i><i><i>\n{#z}{k=~a}\n~~b~~', '\\<i>\\<i><i>\n{#z}{k=\\~a}\n\\~\\~b~~'],
  ['_z *_!_ [x](a) *b [x](a) *c', '\\_z *\\_!_ [x](a) \\*b [x](a) \\*c'],
])('rechecks dependencies exposed in later rounds of %j', (input, expected) => {
  expect(format(input)).toBe(expected + '\n')
  expect(write(parse(input))).toBe(expected + '\n')
  expect(format(expected)).toBe(expected + '\n')
})

it('checks a word boundary across adjacent text nodes', () => {
  const tree = parse('*_x_ [x](a) *b')
  const para = tree.children[0]
  if (para?.type !== 'paragraph') throw new Error('expected a paragraph')
  para.children.splice(0, 1, { type: 'text', value: '*' }, { type: 'text', value: '_x_ ' })
  expect(write(tree)).toBe('*\\_x_ [x](a) \\*b\n')
})

it('schedules tags beside equals signs even when overlapping tildes need separate scans', () => {
  const input = '~~a '.repeat(64) + 'end~~ x ~~~ ' + 'x=<i> '.repeat(65).trim()
  const expected = '\\~\\~a '.repeat(64) + 'end~~ x ~~~ ' + 'x=\\<i> '.repeat(65).trim() + '\n'
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(checkWriter(input)).toBeNull()
})

it('settles completed pairs before an overlapping tilde run without starving other lines', () => {
  const input = '~~a '.repeat(65) + 'end~~ x ~~~ ' + '<i>'.repeat(66) + '\n{k=x}'
  const expected = '\\~\\~a '.repeat(65) + 'end~~ x ~~~ ' + '\\<i>'.repeat(66) + '\n{k=x}\n'
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(checkWriter(input)).toBeNull()
})

it.each([
  ['^ test <b> {k="<i>"}', '\\^ test \\<b> {k="<i>"}'],
  ['<b>\n{_=a_}', '\\<b>\n{\\_=a_}'],
  ['> <b>\n> {_=a_}', '> \\<b>\n> {\\_=a_}'],
])('recomputes the first reported marks on each surviving spelling of %j', (input, expected) => {
  expect(format(input)).toBe(expected + '\n')
  expect(write(parse(input))).toBe(expected + '\n')
  expect(format(expected)).toBe(expected + '\n')
  expect(render(input)).toBe(render(expected))
  expect(checkWriter(input)).toBeNull()
})

it.each([
  ['~a '.repeat(65) + 'end~ ~~a~~ ' + '<i>'.repeat(65) + '\n{k=x}',
    '\\~a '.repeat(65) + 'end~ \\~\\~a~~ ' + '\\<i>'.repeat(65) + '\n{k=x}'],
  ['~~a '.repeat(64) + 'end~~ x ~ ' + '[x](u) *b '.repeat(65).trim(),
    '\\~\\~a '.repeat(64) + 'end~~ x ~ ' + '[x](u) \\*b '.repeat(65).trim()],
])('settles mixed tilde pairs and independent requests in bounded parses, case %#', (input, expected) => {
  const result = writeTreeWithStats(parse(input), undefined)
  expect(result.output.source).toBe(expected + '\n')
  expect(result.stats.parses).toBeLessThan(12)
  expect(format(input)).toBe(expected + '\n')
  expect(format(expected)).toBe(expected + '\n')
  expect(render(input)).toBe(render(expected))
  expect(checkWriter(input)).toBeNull()
})

it('reads a double tilde across adjacent text nodes before committing the next tag', () => {
  const input = '<a><b> ~~a {k="~~b~~"}'
  const tree = parse(input)
  const para = tree.children[0]
  if (para?.type !== 'paragraph') throw new Error('expected a paragraph')
  const text = para.children[0]
  if (text?.type !== 'text') throw new Error('expected text')
  para.children.splice(0, 1, { type: 'text', value: text.value.slice(0, 8) }, { type: 'text', value: text.value.slice(8) })
  expect(write(tree)).toBe('\\<a><b> \\~\\~a {k="~~b~~"}\n')
  expect(write(tree)).toBe(format(input))
})

it.each([
  ['^ <a><b> ~~a {k="~~b~~"}', '\\^ \\<a><b> \\~\\~a {k="~~b~~"}'],
  ['*x [y](u) *z ~~~x~~ ~~a {k="~~b~~"}', '*x [y](u) \\*z ~~~x~~ \\~\\~a {k="~~b~~"}'],
])('keeps rollback synchronized across competing rules for %j', (input, expected) => {
  expect(format(input)).toBe(expected + '\n')
  expect(format(expected)).toBe(expected + '\n')
  expect(write(parse(input))).toBe(expected + '\n')
  expect(render(input)).toBe(render(expected))
})

it('does not delay unclosed stars behind an unrelated slash and underscore', () => {
  const input = '_a '.repeat(64) + 'z_ /_ ' + '[x](u) *x '.repeat(65).trim()
  const expected = '\\_a '.repeat(64) + 'z_ \\/_ ' + '[x](u) \\*x '.repeat(65).trim() + '\n'
  const result = writeTreeWithStats(parse(input), undefined)
  expect(result.output.source).toBe(expected)
  expect(result.stats.parses).toBeLessThan(12)
  expect(checkWriter(input)).toBeNull()
})

it('rechecks the shorter tilde run after its last two marks escape', () => {
  const input = '~~a~~~~b~~ <i><i>'
  const expected = '\\~\\~a\\~\\~\\~\\~b~~ \\<i>\\<i>\n'
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(checkWriter(input)).toBeNull()
})

it.each([':', '<', '~'])('settles deferred pairs when %j produces no text warning', tail => {
  const input = '_a '.repeat(65) + 'z_ ' + tail
  const expected = '\\_a '.repeat(65) + 'z_ ' + tail + '\n'
  expect(write(parse(input), { check: false })).toBe(expected)
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it.each(['a _x%% carve-lint- x_', 'a _x%% carve-lint-disable x_', '> %% carve-lint-disable-next-line\n> _x_'])(
  'distinguishes control comments from prose in %j', input => {
    expect(checkWriter(input)).toBeNull()
  },
)

it.each([
  ['@a', '\\='], ['*a*', '\\='], ['a', '='], ['<https://a.com>', '='],
])('respects the text boundary after %j when retrying a shorter tag batch', (prefix, mark) => {
  for (const tail of ['', '<x>', '<x><x>', '<x>'.repeat(6)]) {
    const input = prefix + '=<i>x= <b> {k="<u>"}' + tail
    const expected = prefix + mark + '\\<i>x= \\<b> {k="<u>"}' + tail + '\n'
    expect(format(input)).toBe(expected)
    expect(format(expected)).toBe(expected)
    expect(checkWriter(input)).toBeNull()
  }
})

it.each([
  'x\n{_=<i>_x_}',
  '> x\n> {_=<i>_x_}',
  '- x\n  {_=<i>_x_}',
  'x\n{_=<i>_x_}\n<b>',
  'x\n{_=<i>_x}\nz_}',
])('checks intermediate readback before a brace escape can undo a span in %j', input => {
  expect(format(input)).toBe(input + '\n')
  expect(write(parse(input), { check: false })).toBe(input + '\n')
  expect(checkWriter(input)).toBeNull()
})

it('still escapes the invalidated attribute when there is no braced closer', () => {
  const input = 'x\n{_=<i>foo}'
  expect(format(input)).toBe('x\n\\{_=\\<i>foo}\n')
  expect(checkWriter(input)).toBeNull()
})

it.each(['`_}`', '[_}](u)', '[y](_})', '{_x_}'])(
  'settles a chain of exposed braces before a closer in another slot, case %#', tail => {
    const input = 'x\n' + '{_=(*3}\n[y](u)\n'.repeat(65) + tail
    const expected = 'x\n' + '\\{_=(\\*3}\n[y](u)\n'.repeat(65) + tail + '\n'
    const result = writeTreeWithStats(parse(input), undefined)
    expect(result.output.source).toBe(expected)
    expect(result.stats.parses).toBeLessThan(12)
    expect(format(expected)).toBe(expected)
    expect(checkWriter(input)).toBeNull()
  },
)

it.each([
  '_a {_=<a>_}',
  '_a {_=<a>x_}',
  '_a {_=<a>_} <c>',
  '_a _a {_=<a>_x_}',
  '> _a {_=<a>_}',
])('does not mask a failed tag round with a later underline escape in %j', input => {
  expect(format(input)).toBe(input + '\n')
  expect(write(parse(input))).toBe(input + '\n')
  expect(checkWriter(input)).toBeNull()
})

it('allows simultaneous underline and tag escapes when their round reads back', () => {
  const input = '_a {_=<a>_} _x_'
  expect(format(input)).toBe('\\_a {\\_=\\<a>\\_} \\_x_\n')
  expect(checkWriter(input)).toBeNull()
})

it.each(['*', '/'])('does not hide a new bare %s span with a later opener escape', mark => {
  const input = `x {k=${mark}a<i>} (${mark}_ [x](a) ${mark}x`
  expect(format(input)).toBe(input + '\n')
  expect(write(parse(input))).toBe(input + '\n')
  expect(checkWriter(input)).toBeNull()
})

it.each(['_', '~', '=', '**', '~~'])('uses quoted backslashes when scheduling a %s pair beside a tag', mark => {
  const input = `<b> {k="\\${mark}a${mark}"}`
  const expected = '\\' + input + '\n'
  expect(format(input)).toBe(expected)
  expect(write(parse(input))).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(checkWriter(input)).toBeNull()
})

it.each(['_', '~', '='])('skips an unpositioned %s pair in a joined cell before a tag', mark => {
  const input = `| {k="${mark}x${mark}"} |\n+ b |\n| <i> |`
  const expected = input.replace('<i>', '\\<i>') + '\n'
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(checkWriter(input)).toBeNull()
})

it('verifies a second-round attribute change before an earlier star escapes in round three', () => {
  const input = '~a x {k=*a.~} (*_ end~ [x](a) *x [x](a) *x'
  const expected = '\\~a x {k=*a.~} (*_ end~ [x](a) *x [x](a) \\*x\n'
  expect(format(input)).toBe(expected)
  expect(write(parse(input))).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(checkWriter(input)).toBeNull()
})

it.each([
  ['| _a _b_ |\n+ more |', '| \\_a \\_b_ |\n+ more |'],
  ['> | _a _b_ |\n> + more |', '> | \\_a \\_b_ |\n> + more |'],
  ['- | _a _b_ |\n  + more |', '- | \\_a \\_b_ |\n  + more |'],
  ['| ~a ~b~ |\n+ more |', '| \\~a \\~b~ |\n+ more |'],
  ['|#d=k=|\n+b|', '| #d\\=k= |\n+ b |'],
  ['| _a _b_ |\n+ more |\n| <i> |', '| \\_a \\_b_ |\n+ more |\n| \\<i> |'],
])('preserves ordinary pair escapes in continued fragments (CC-8324), case %#', (input, expected) => {
  expect(format(input)).toBe(expected + '\n')
  expect(format(expected)).toBe(expected + '\n')
  expect(checkWriter(input)).toBeNull()
})

it.each(['_', '~', '=', '~~'])('batches a shared %s closer within a continued cell fragment', mark => {
  const input = '| ' + (mark + 'a ').repeat(80) + 'z' + mark + ' |\n+ more |'
  const escaped = mark.split('').map(ch => '\\' + ch).join('')
  const expected = '| ' + (escaped + 'a ').repeat(80) + 'z' + mark + ' |\n+ more |\n'
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it.each(['_', '~', '=', '~~', '**'])('keeps %s pairs within their cell fragment (C2-B-223)', mark => {
  const input = `| ${mark}a |\n+ b${mark} |`
  expect(format(input)).toBe(input + '\n')
})

it.each([
  ['| <https://x.y>=a= |\n+ _more_ |', '| <https://x.y>=a= |\n+ \\_more_ |'],
  ['| _x_ |\n+ =a=<https://x.y> |', '| \\_x_ |\n+ =a=<https://x.y> |'],
])('respects inline boundaries on the outer ends of continued fragments, case %#', (input, expected) => {
  expect(format(input)).toBe(expected + '\n')
  expect(format(expected)).toBe(expected + '\n')
})

it('starts the pair scan again even when a previous fragment consumed the apparent closer', () => {
  const input = '| _x |\n+ (_foo_) |'
  expect(format(input)).toBe('| _x |\n+ (\\_foo_) |\n')
})

it('does not use an escaped brace to promote a later emphasis request', () => {
  const input = 'x {k=*a<i>} [t](u)\\{b=(*_} [x](a) *x'
  expect(format(input)).toBe(input + '\n')
  expect(write(parse(input))).toBe(input + '\n')
  expect(checkWriter(input)).toBeNull()
})

it.each(['_', '~', '=', '~~', '**'])('scans a continued cell independently of text leaf splits for %s', mark => {
  for (const [first, last] of [['x', mark + 'a' + mark], [mark + 'a', 'b' + mark]] as const) {
    const source = `| ${first} |\n+ ${last} |`
    const expected = format(source)
    for (let split = 1; split <= first.length + last.length; split++) {
      const { tree, layout } = parseWithLayout(source, { extensions: [] })
      const wrap = layout.nodes.find(entry => entry.wraps)?.wraps?.[0]
      if (!wrap) throw new Error('missing wrap')
      const parent = nodeAt(tree, wrap.path.slice(0, wrap.path.lastIndexOf('/children/')))
      if (parent?.type !== 'cell_paragraph') throw new Error('missing cell paragraph')
      const value = first + ' ' + last
      parent.children = [{ type: 'text', value: value.slice(0, split) }, { type: 'text', value: value.slice(split) }]
      if (split < wrap.offset) {
        wrap.path = wrap.path.slice(0, -1) + '1'
        wrap.offset -= split
      }
      expect(write(tree, { layout })).toBe(expected)
      expect(write(tree, { layout, check: false })).toBe(expected)
    }
  }
})

it.each([['~{v}', '\\~{v}'], ['**x**', '\\*\\*x**']])('rolls back a continued pair alongside a failed tag after %s', (trigger, escaped) => {
  const input = `- | _a _b_ |\n  + more |\n- ${trigger} <a> {k="<i>"}`
  const expected = `- | \\_a _b_ |\n  + more |\n- ${escaped} \\<a> {k="<i>"}\n`
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(render(input)).toBe(render(expected))
})

it.each(['~a~', '.~a~', '.~~a~~'])('checks the first round before a fragment delimiter can hide a new span, case %#', value => {
  const input = `| _a {_=${value}._} |\n+ more |\n`
  expect(format(input)).toBe(input)
})

it.each(['_', '~', '='])('keeps %s after an escaped quote visible in a continued fragment', mark => {
  const input = `| {\\"} ${mark}y${mark} |\n+ more |`
  const expected = `| {\\"} \\${mark}y${mark} |\n+ more |\n`
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it.each(['[z]({b=)', '![z]({b=)', '`{b=`'])('excludes a brace in %s from attribute triggers', opaque => {
  const input = `x {k=*a<i>} ${opaque}(*_} [x](a) *x`
  expect(format(input)).toBe(input + '\n')
  expect(write(parse(input))).toBe(input + '\n')
  expect(checkWriter(input)).toBeNull()
})

it.each(['_', '~', '=', '~~', '**'])('defers %s pairs until cell layout even on unchecked writes', mark => {
  for (const input of [`| ${mark}a |\n+ b${mark} |`, `| x |\n+ ${mark}a${mark} |`, '|#d=k=|\n+b|']) {
    const { tree, layout } = parseWithLayout(input, { extensions: [] })
    const expected = format(input)
    expect(write(tree, { layout, check: false })).toBe(expected)
    expect(write(tree, { layout })).toBe(expected)
  }
})

it('discards cross-fragment pairs before scheduling adjacent tags', () => {
  const input = '| **a |\n+ b** |\n| ' + '<i>'.repeat(65) + ' |'
  const expected = input.replaceAll('<i>', '\\<i>') + '\n'
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it.each(['_', '~', '=', '~~'])('keeps a quoted %s opener in the fragment scan across rounds', mark => {
  for (const tail of ['', '\n| <i> |', '\n| <i> {k="<u>"} |']) {
    const first = `| {k="${mark}a"} ${mark}b${mark} |\n+ more |`
    const expected = first + tail.replace('<i>', '\\<i>') + '\n'
    expect(format(first + tail)).toBe(expected)
    expect(format(expected)).toBe(expected)
  }
})
