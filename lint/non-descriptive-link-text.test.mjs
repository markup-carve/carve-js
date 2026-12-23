import { expect, it } from 'vitest'
import { indexTermExtension, spoiler, wikilinks } from '../public/extensions.ts'
import { lint } from './lint.ts'

const options = { rules: { 'non-descriptive-link-text': 'on' } }

it.each([
  ['[here](x){aria-label="Install docs"}', 0],
  ['[here](x){ARIA-LABEL="Install docs"}', 0],
  ['[click /here/](y)', 1],
  ['[Read  *More*](y)', 1],
  ['[here](x){aria-label="here"}', 1],
  ['[here](x){aria-label=""}', 1],
  ['[here][missing]', 0],
  ['[here ![i](a.png)](x)', 0],
])('non-descriptive-link-text on %s reports %i findings', (source, count) => {
  expect(lint(source, options).filter((entry) => entry.code === 'non-descriptive-link-text')).toHaveLength(count)
})

it.each([
  ['[:wiki[X|here]](u)', [0]],
  ['[:wiki[here|X]](u)', []],
  ['[*:wiki[X|here]*](u)', [0]],
  ['[click :wiki[X|here]](u)', [0]],
  [':index[[:wiki[X|here]](u)]', [7]],
  ['[:spoiler[![here](a)]](u)', []],
  ['[:index[a]here](u)', [0]],
  ['[:wiki[X|here]](u){aria-label="Docs"}', []],
])('reads the fallback of a claimed extension in the link text of %s', (source, starts) => {
  const extensions = [...wikilinks().extensions, indexTermExtension, ...spoiler().extensions]
  const found = lint(source, { ...options, extensions }).filter((entry) => entry.code === 'non-descriptive-link-text')
  expect(found.map((entry) => entry.range.startOffset)).toEqual(starts)
})
