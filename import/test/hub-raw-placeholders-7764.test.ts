import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { RawPlaceholders } from '../src/raw-placeholders.ts'
import { unusedMark } from '../src/unused-mark.ts'

const FENCE = '```'
const imported = (from: 'markdown' | 'gfm' | 'djot', input: string): string => importDocument(input, { from }).source

// Every spelling the hub has used or derives for its raw placeholders, break marks and heading reference markers.
const LOOKALIKES = ['carve-hub-raw-0', 'carve-hub-raw-1', 'carve-hub-raw-x0-0', 'carve-hub-raw-x1-0', 'carve-hub-raw-',
  'carve-hub-break', 'carve-hub-break-0', 'carve-hub-break-x1', 'carve-djot-heading-ref-0', 'carve-djot-heading-ref-x1-0']
const neutral = (text: string): string => text.replaceAll('carve-', 'plain-')

describe('carve#7764: an authored comment is never taken for a hub raw placeholder', () => {
  it('keeps the comment of the fixture input (test-commonmark-b60e13ef95)', () => {
    const expected = `x \`<!--carve-hub-raw-0-->\`{=html}\n\n${FENCE}=html\n<div>y</div>\n${FENCE}\n`
    for (const from of ['markdown', 'gfm'] as const) {
      expect(importDocument('x <!--carve-hub-raw-0-->\n\n<div>y</div>\n', { from, math: true }).source).toBe(expected)
    }
    expect(imported('djot', `x \`<!--carve-hub-raw-0-->\`{=html}\n\n${FENCE} =html\n<div>y</div>\n${FENCE}\n`)).toBe(expected)
  })

  const markdownHosts = [
    (c: string) => `x ${c}\n\n<div>y</div>\n`,
    (c: string) => `${c}\n\n<div>y</div>\n`,
    (c: string) => `- x ${c}\n<div>y</div>\n`,
    (c: string) => `> x ${c}\n>\n> <div>y</div>\n`,
    (c: string) => `| a |\n| - |\n| ${c} |\n\n<div>y</div>\n`,
    (c: string) => `<!-- carve: :: t -->\n- x ${c}\n<!-- carve: -->\n\n<div>y</div>\n`,
  ]
  const djotHosts = [
    (c: string) => `x \`${c}\`{=html}\n\n${FENCE} =html\n<div>y</div>\n${FENCE}\n`,
    (c: string) => `${FENCE} =html\n${c}\n${FENCE}\n\n${FENCE} =html\n<div>y</div>\n${FENCE}\n`,
    (c: string) => `x\\\ny \`${c}\`{=html}\n`,
    (c: string) => `# Head\n\nsee [Head][] \`${c}\`{=html}\n`,
  ]
  const cases = LOOKALIKES.flatMap(mark => [
    ...markdownHosts.flatMap(host => (['markdown', 'gfm'] as const).map(from => ({ from, mark, input: host(`<!--${mark}-->`) }))),
    ...djotHosts.map(host => ({ from: 'djot' as const, mark, input: host(`<!--${mark}-->`) })),
  ])

  it.each(cases)('$from writes $input as it writes a comment with any other text', ({ from, mark, input }) => {
    expect(imported(from, input)).toBe(imported(from, input.replaceAll(mark, neutral(mark))).replaceAll(neutral(mark), mark))
  })
})

describe('RawPlaceholders', () => {
  it('spells a mark the input does not hold and reads back only its own comments', () => {
    const plain = new RawPlaceholders('text')
    const comment = plain.add('html', '<div>y</div>\n')
    expect(comment).toBe('<!--carve-hub-raw-0-->')
    expect(plain.fromComment(comment, false)?.value).toBe('<div>y</div>\n')
    expect(plain.fromComment(`${comment}\n`, true)?.value).toBe('<div>y</div>\n')
    expect(plain.fromComment(comment, true)).toBeUndefined()
    expect(plain.fromCommentData('carve-hub-raw-1')).toBeUndefined()

    const authored = new RawPlaceholders('<!--carve-hub-raw-0--> <!--carve-hub-raw-x0-0-->')
    const own = authored.add('html', 'z')
    expect(own).toBe('<!--carve-hub-raw-x1-0-->')
    expect(authored.fromComment('<!--carve-hub-raw-0-->', false)).toBeUndefined()
    expect(authored.fromComment('<!--carve-hub-raw-x0-0-->', false)).toBeUndefined()
    expect(authored.fromComment(own, false)?.value).toBe('z')
  })
})

describe('unusedMark', () => {
  it('returns a short mark the input does not contain, in one pass', () => {
    expect(unusedMark('text', 'm')).toBe('m')
    expect(unusedMark('m', 'm')).toBe('m-x1')
    expect(unusedMark('m-x m-x1', 'm')).toBe('m-x2')
    expect(unusedMark('m-x9 m-x099', 'm')).toBe('m-x1')
    expect(unusedMark('m-x1 '.repeat(100000), 'm')).toBe('m-x2')
    expect(unusedMark(`m-x${'1'.repeat(20000)}`, 'm')).toBe('m-x2')
    const crowded = Array.from({ length: 20000 }, (_, index) => 'carve-hub-raw-x' + String(index)).join(' ')
    const mark = unusedMark(crowded, 'carve-hub-raw')
    expect(crowded.includes(mark)).toBe(false)
    expect(mark).toBe('carve-hub-raw-x20000')
  })
})
