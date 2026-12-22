import { expect, it } from 'vitest'
import { render } from '../src/index.ts'

it('checks the caption mark against source across smart punctuation tokens (#6691)', () => {
  for (const [source, expected] of [['#--', '#–'], ['a#--- #', 'a#— 1'], ['#-', '#-'], ['#.', '1.']]) {
    expect(render('| a |\n^ ' + source)).toContain('<caption>' + expected + '</caption>')
  }
})
