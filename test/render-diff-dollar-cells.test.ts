import { expect, it } from 'vitest'
import { parse, renderDiff } from '../public/index.ts'

it.each(['$$', '$&', "$'"])('writes the text %s of a removed table foot as it stands', (sign) => {
  const diff = (text: string): string =>
    renderDiff(parse(`{header-rows=1 footer-rows=1}\n|= A |\n| b |\n| \`${text}\` |\n`), parse('|= A |\n| b |\n'))
  expect(diff(sign)).toBe(diff('mark').replace('mark', () => sign.replace('&', '&amp;')))
})
