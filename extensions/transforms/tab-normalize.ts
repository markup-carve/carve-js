import { bundleOf, type ExtensionBundle } from '../../src/extensions/standard/bundle.ts'
import type { DocumentTransform } from '../../src/extensions/types.ts'
import type { DocumentNode } from '../../src/ast.ts'
import { walkView } from './view.ts'
import { CarveOptionError } from '../../src/options.ts'

export interface TabNormalizeOptions {
  /** Spaces per tab, an integer from 0 to 16. Default 2. */
  width?: number
}

/** Replaces each tab in code blocks and code spans with `width` spaces in the render view. */
export function tabNormalize(options: TabNormalizeOptions = {}): ExtensionBundle {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new CarveOptionError('options', 'not an object')
  }
  for (const key of Object.keys(options)) if (key !== 'width') throw new CarveOptionError(key, 'unknown option', 'unknown-option')
  const width = options.width ?? 2
  if (!Number.isInteger(width) || width < 0 || width > 16) throw new CarveOptionError('width', 'tab width must be an integer from 0 to 16')
  const spaces = ' '.repeat(width)
  const transform: DocumentTransform = { transform(view: DocumentNode) {
    walkView(view, (nodes) => {
      for (const node of nodes) if (node.type === 'code_block' || node.type === 'code') node.value = node.value.replaceAll('\t', spaces)
    }, view.extensions)
    return view
  } }
  return bundleOf({ name: 'carve.tabNormalize', version: '1', props: {}, slots: {}, documentTransform: transform })
}
