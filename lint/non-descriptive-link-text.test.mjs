import { expect, it } from 'vitest'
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
