// carve#7182: a mark whose edge spaces move outside its run is still checked for flanking.
import { micromark } from 'micromark'
import { gfm, gfmHtml } from 'micromark-extension-gfm'
import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const md = (source: string): string => toMarkdown(parse(source)).output
const gfmHtmlOf = (markdown: string): string =>
  micromark(markdown, { allowDangerousHtml: true, extensions: [gfm()], htmlExtensions: [gfmHtml()] })

describe('a delimiter run with an edge space moved outside', () => {
  it.each([
    ['a{~! ~}b', 'a<del>!</del> b\n'],
    ['a{*! *}b', 'a<strong>!</strong> b\n'],
    ['a{~ !~}b', 'a <del>!</del>b\n'],
    ['a{* !*}b', 'a <strong>!</strong>b\n'],
    ['ab{~<中 ~}.c', 'ab<del><中</del> .c\n'],
  ])('writes the HTML element where the run does not flank: %s', (source, expected) => {
    expect(md(source)).toBe(expected)
    expect(gfmHtmlOf(expected)).toMatch(/<(del|strong)>/u)
  })

  it.each([
    ['a{~b ~}c', 'a~~b~~ c\n'],
    ['a {*!b *}c', 'a **!b** c\n'],
    ['a{* b*}!', 'a **b**!\n'],
  ])('keeps the Markdown run where it flanks: %s', (source, expected) => {
    expect(md(source)).toBe(expected)
  })
})
