import { describe, expect, it } from 'vitest'
import { parse } from '../../src/api.ts'
import { toMarkdown } from '../../src/export/index.ts'
import { importDocument } from '../src/index.ts'

const A = '<abbr title="x">A</abbr>'
const written = (source: string): string => toMarkdown(parse(source)).output
const readBack = (markdown: string): string[] =>
  importDocument(markdown, { from: 'gfm' }).tree.children.map(({ type }) => type)

describe('the start of a Markdown export does not read as frontmatter (C2-T-084, carve#9034)', () => {
  it.each<[string, string, string, string[]]>([
    ['CC-9713: a break behind a definition', '*[A]: x\n\n***\n\nk: A\n\n***\n', `***\n\nk: ${A}\n\n---\n`,
      ['thematic_break', 'paragraph', 'thematic_break']],
    ['CC-9714: a line of pluses behind a definition', '*[A]: x\n\n+++\nk = A\n+++\n', `\\+++\nk = ${A}\n+++\n`, ['paragraph']],
    ['a break at the start of the document', '***\n\nk: b\n\n***\n', '***\n\nk: b\n\n---\n',
      ['thematic_break', 'paragraph', 'thematic_break']],
    ['a line of pluses at the start of the document', '+++\nk = b\n+++\n', '\\+++\nk = b\n+++\n', ['paragraph']],
    ['pluses that close in a later paragraph', '+++\n\nk\n\n+++\n\nb\n', '\\+++\n\nk\n\n+++\n\nb\n',
      ['paragraph', 'paragraph', 'paragraph', 'paragraph']],
    ['a break behind a left-out metadata block', '*[A]: x\n\n---yaml\nq: 1\n---\n\n***\n\nk: A\n\n***\n',
      `***\n\nk: ${A}\n\n---\n`, ['thematic_break', 'paragraph', 'thematic_break']],
    ['text behind the closing fence', '***\n\nk: b\n\n***\n\nc\n', '***\n\nk: b\n\n---\n\nc\n',
      ['thematic_break', 'paragraph', 'thematic_break', 'paragraph']],
    ['a heading line that YAML takes as a comment', '***\n\n= h\n\nk: b\n\n***\n', '***\n\n# h\n\nk: b\n\n---\n',
      ['thematic_break', 'heading', 'paragraph', 'thematic_break']],
    ['a break in a flattened container', '::: x\n***\n\nk: b\n:::\n\n***\n', '***\n\nk: b\n\n---\n',
      ['thematic_break', 'paragraph', 'thematic_break']],
    ['a typed opener written as text', '\\-\\-\\- yaml\nk: b\n\n***\n', '\\--- yaml\nk: b\n\n---\n', ['paragraph', 'thematic_break']],
    ['a byte-order mark before the text', '*[A]: x\n\n\uFEFF+++\nk\n+++\n', '\uFEFF\\+++\nk\n+++\n', ['paragraph']],
  ])('%s', (_name, source, output, types) => {
    expect(written(source)).toBe(output)
    expect(readBack(output)).toEqual(types)
  })

  it.each<[string, string, string]>([
    ['CC-9715: text that is no mapping', '*[A]: x\n\n***\n\nA\n\n***\n', `---\n\n${A}\n\n---\n`],
    ['a missing closing fence', '***\n\nk: b\n', '---\n\nk: b\n'],
    ['a missing closing fence of pluses', '+++\nk = b\n', '+++\nk = b\n'],
    ['text behind the closing pluses', '+++\nk = b\n+++ c\n', '+++\nk = b\n+++ c\n'],
    ['a break with a second one right behind it', '***\n\n***\n\nk: b\n\n***\n', '---\n\n---\n\nk: b\n\n---\n'],
    ['a break inside the text', 'k: b\n\n***\n\nk: b\n\n***\n', 'k: b\n\n---\n\nk: b\n\n---\n'],
    ['real frontmatter', '---\nk: b\n---\n\n***\n\nk: b\n\n***\n', '---\nk: b\n---\n\n---\n\nk: b\n\n---\n'],
    ['real frontmatter and a definition', '---\nk: b\n---\n\n*[A]: x\n\n+++\nA\n+++\n', `---\nk: b\n---\n\n+++\n${A}\n+++\n`],
  ])('keeps the output for %s', (_name, source, output) => {
    expect(written(source)).toBe(output)
  })

  it('guards the start where a profile leaves the frontmatter out', () => {
    const { output } = toMarkdown(parse('---\na: 1\n---\n\n+++\nk = b\n+++\n'), { profile: 'comment' })
    expect(output).toBe('\\+++\nk = b\n+++\n')
  })
})
