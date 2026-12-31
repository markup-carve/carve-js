import { fromMarkdown } from 'mdast-util-from-markdown'
import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('carve#8927: the Markdown export writes an empty destination in front of a title as <>', () => {
  it.each([
    ['a link', '[x]( "tip")\n', '[x](<> "tip")\n'],
    ['an image', 'a ![x]( "tip")\n', 'a ![x](<> "tip")\n'],
    ['an image on its own line', '![x]( "tip")\n', '![x](<> "tip")\n'],
    ['a title attribute', '[x](){title="tip"}\n', '[x](<> "tip")\n'],
    ['a denied destination', '[x](javascript:a "tip")\n', '[x](<> "tip")\n'],
    ['a denied source', 'a ![x](javascript:a "tip")\n', 'a ![x](<> "tip")\n'],
    ['a denied autolink with a title', '<javascript:a>{title="tip"}\n', '[javascript:a](<> "tip")\n'],
    ['an empty title', '[x]( "")\n', '[x](<> "")\n'],
  ])('%s', (_name, source, expected) => {
    const output = markdown(source)
    expect(output).toBe(expected)
    const paragraph = fromMarkdown(output).children[0]
    const target = paragraph?.type === 'paragraph' ? paragraph.children.at(-1) : undefined
    expect(target).toMatchObject({ url: '', title: output.includes('tip') ? 'tip' : null })
  })

  it.each([
    ['[x]()\n', '[x]()\n'],
    ['a ![x]()\n', 'a ![x]()\n'],
    ['[x](javascript:a)\n', '[x]()\n'],
    ['[x](/u "tip")\n', '[x](/u "tip")\n'],
  ])('leaves %j as it is', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})
