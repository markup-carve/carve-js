import { expect, it } from 'vitest'
import { details, tabs } from '../public/extensions.ts'
import { lint } from './lint.ts'

const options = { extensions: [...details().extensions, ...tabs().extensions] }

it('retains the div ancestor of a claimed body without duplicating fallback findings (carve#8396)', () => {
  expect(lint(':::details\n[k]: u\n:::', options)).toMatchObject([
    { code: 'definition-in-container', path: '/children/0/slots/body/0', range: { startOffset: 11, endOffset: 15 } },
  ])
})

it('compares bare runs against claimed openers, respecting later closers (carve#8385)', () => {
  expect(lint(':::tabs\n::::tab "a"\n:::', options)).toMatchObject([
    { code: 'unclosed-container-fence', path: '/children/0/slots/tabs/0' },
    { code: 'colon-fence-length-mismatch', range: { startOffset: 20, endOffset: 23 } },
  ])
  expect(lint('::::details\n:::', options).map(entry => entry.code)).toEqual([
    'unclosed-container-fence', 'colon-fence-length-mismatch', 'unclosed-container-fence',
  ])
  expect(lint('::::details\n:::\ntext\n:::\n::::', options)).toEqual([])
})
