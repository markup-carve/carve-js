import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('resolved table alignment in Markdown (carve#7249)', () => {
  it.each([
    ['{aligns=left}\n|={>} A |\n| a |\n', '| A |\n| ---: |\n| a |\n'],
    ['{aligns=right}\n|={<} A |\n| a |\n', '| A |\n| :--- |\n| a |\n'],
    ['{aligns=right}\n|={~} A |\n| a |\n', '| A |\n| :---: |\n| a |\n'],
    ['{aligns=left,left}\n|= B |={>} A |\n| b | a |\n', '| B | A |\n| :--- | ---: |\n| b | a |\n'],
    ['{aligns=right}\n|={>} A |\n| a |\n', '| A |\n| ---: |\n| a |\n'],
  ])('uses the resolved column alignment for %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})
