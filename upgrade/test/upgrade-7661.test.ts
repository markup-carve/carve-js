import { describe, expect, it } from 'vitest'
import { upgrade } from '../src/upgrade.ts'

describe('carve#7661 U-448', () => {
  it.each([
    ['{% note %}![a](b.png)', '{% note %}\n\n![a](b.png)'],
    ['{% a %}{% b %}![a](b.png)', '{% a %}\n\n{% b %}\n\n![a](b.png)'],
    ['> {% note %}![a](b.png)', '> {% note %}\n>\n> ![a](b.png)'],
    ['> {% a %}{% b %}![a](b.png)', '> {% a %}\n>\n> {% b %}\n>\n> ![a](b.png)'],
    ['- {% note %}![a](b.png)', '- {% note %}\n\n  ![a](b.png)'],
    ['- > {% note %}![a](b.png)', '- > {% note %}\n  >\n  > ![a](b.png)'],
    ['Text.\n\n{% a %}![a](b.png)\n\nMore.\n\n{% b %}![c](d.png)\n', 'Text.\n\n{% a %}\n\n![a](b.png)\n\nMore.\n\n{% b %}\n\n![c](d.png)\n'],
  ])('moves comments with text before a block image into their own paragraph', (source, output) => {
    const result = upgrade(source)
    expect(result.output).toBe(output)
    expect(result.check).toBe('pass')
    expect(result.records.some((record) => record.entry === 'U-448')).toBe(true)
  })

  it.each([
    ['Text.\n\n{%%}![a](b.png)\n\nMore.\n', 'Text.\n\n![a](b.png)\n\nMore.\n'],
    ['Text.\n\n{%%}![a](b.png)\n\nMore.\n\n{%%}![c](d.png)\n\nEnd.\n', 'Text.\n\n![a](b.png)\n\nMore.\n\n![c](d.png)\n\nEnd.\n'],
  ])('drops every empty comment before a block image under U-216', (source, output) => {
    const result = upgrade(source)
    expect(result.output).toBe(output)
    expect(result.check).toBe('pass')
    expect(result.records.map((record) => record.entry)).toContain('U-216')
    expect(result.records.map((record) => record.entry)).not.toContain('U-448')
  })

  it.each([
    'See {%%}![a](b.png) here.',
    '![a](b.png)\n',
  ])('leaves other image shapes unchanged', (source) => {
    const result = upgrade(source)
    expect(result.output).toBe(source)
    expect(result.records.some((record) => record.entry === 'U-448')).toBe(false)
  })
})
