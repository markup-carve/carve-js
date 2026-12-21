import type { ExtensionDefinition } from '../src/extensions/types.ts'

export const box = (shared: boolean): ExtensionDefinition => ({
  name: 'test.box', version: '1', matcher: { form: 'inline', name: 'box' }, props: {}, slots: {},
  transform: claim => claim.form !== 'inline' ? null : ({
    type: 'inline_extension', name: 'test.box', version: '1', children: claim.children,
    fallback: shared ? claim.children : [],
  }),
})
