import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

function dropped(input: string, foreignType: string): { startOffset: number, endOffset: number } | undefined {
  return importDocument(input, { from: 'html' }).diagnostics
    .find(entry => entry.code === 'import-element-dropped' && entry.foreignType === foreignType)?.range
}

describe('carve-js#6465: an element popped by text or the end of the input ends at that token', () => {
  it.each([
    ['<template onclick=x>a', 'template', 0, 21],
    ['<template onclick=x><div>a</div>b', 'template', 0, 33],
    ['<title onclick=x>a', 'title', 0, 18],
    ['<!DOCTYPE html></style><head onclick=2></em>', 'head', 23, 44],
    ['<textarea onclick=x>\n', 'textarea', 0, 21],
  ])('%j', (input, foreignType, startOffset, endOffset) => {
    expect(dropped(input, foreignType)).toEqual({ startOffset, endOffset })
  })

  it('ends a head popped by text at the first character outside it', () => {
    expect(dropped('<!DOCTYPE html><head onclick=2>  xyz<p>y</p>', 'head')).toEqual({ startOffset: 15, endOffset: 33 })
    expect(dropped('<!DOCTYPE html><head onclick=2><!--c-->b', 'head')).toEqual({ startOffset: 15, endOffset: 39 })
  })

  it('ends every raw-text and template variant at the end of the input', () => {
    const opens = ['template', 'title', 'textarea', 'style']
    const bodies = ['', 'a', '<div>a</div>b', '<!--c-->', ' ', '<b>z']
    const tails = ['', '</em>', '</div>', 'b', ' x']
    for (const name of opens) {
      for (const body of bodies) {
        for (const tail of tails) {
          const input = `<${name} onclick=x>${body}${tail}`
          expect(dropped(input, name), input).toEqual({ startOffset: 0, endOffset: input.length })
        }
      }
    }
  })
})
