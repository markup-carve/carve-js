// Tables between lone and paired carriage returns, for the everyday and the stress run.
import { importDocument } from '../src/index.ts'

export const fewLines: readonly string[] = ['p', 'a\\\\|b', '|-|']
export const allLines: readonly string[] = [...fewLines, '', '- | -', '> a\\\\|b', '> |-|', '[r\\|s]|z']

const ENDINGS: readonly (readonly [string, string, string])[] = [['\r', '\r', '\r'], ['\r\n', '\r', '\n'], ['\n', '\r', '\r\n']]
const gfm = (source: string): string => importDocument(source, { from: 'gfm' }).source

/** The sources of three of `lines` that import differently than with line feeds only. */
export function misreadEndings(lines: readonly string[]): string[] {
  return lines.flatMap(one => lines.flatMap(two => lines.flatMap(three => ENDINGS.flatMap(([a, b, c]) => {
    const source = `${one}${a}${two}${b}${three}${c}z\n\n[r\\|s]: /u\n`
    return gfm(source) === gfm(source.replace(/\r\n?/gu, '\n')) ? [] : [source]
  }))))
}
