import type { ExtensionRenderer, RenderFunction } from './types.ts'

// Disclosures always forward the title and the body one level inside the host.
// Record this on the functions, so replacing a renderer also replaces its contract.
const disclosures = new WeakSet<RenderFunction>()

export function disclosure(renderer: ExtensionRenderer): ExtensionRenderer {
  if (renderer.render) disclosures.add(renderer.render)
  if (renderer.buildTime) disclosures.add(renderer.buildTime)
  return renderer
}

export function forwardsDisclosure(channel?: RenderFunction): boolean {
  return channel !== undefined && disclosures.has(channel)
}
