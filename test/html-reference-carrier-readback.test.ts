import { expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'

it('C2-H-185: ignores a collapsed carrier whose empty text cannot spell its key', () => {
  const result = importDocument('<p><a data-carve-ref="a]b" data-carve-ref-collapsed></a>x</p>', { from: 'html' })
  expect(result.source).toBe('x\n')
  expect(result.diagnostics.map(({ code }) => code)).toEqual(['import-carrier-ignored'])
})

it('C2-H-185: includes authored attributes when checking a shortcut carrier', () => {
  const result = importDocument('<p>x <a href="/u" data-carve-ref="b" data-carve-ref-shortcut="" id="r">b</a></p>', { from: 'html' })
  expect(result.source).toBe('x [b][b]{#r}\n\n[b]: /u\n')
  expect(result.diagnostics.map(({ code }) => code)).toEqual(['import-carrier-ignored'])
})

it('C2-B-197: leaves a wrapped-alt image inline after rejecting a shortcut carrier', () => {
  const result = importDocument('<p><img src="/o" alt="x\n%% y" data-carve-ref="r" data-carve-ref-shortcut></p>', { from: 'html' })
  expect(result.tree.children[0]?.type).toBe('paragraph')
  expect(result.tree.children[0]).not.toHaveProperty('role')
  expect(result.source).toBe('![x\n%% y][r]\n\n[r]: /o\n')
  expect(result.diagnostics.map(({ code }) => code)).toEqual(['import-carrier-ignored'])
})
