// C2-H-126: the URL that `social` gives for a mention or a tag, shared by the HTML render and the Markdown export.
import { type Social, type SocialRequest } from './options.ts'
import { withoutUnpairedSurrogates } from './unicode.ts'

function templateUrl(template: string | undefined, name: string): string | null {
  return template === undefined ? null : template.replaceAll('{name}', encodeURIComponent(withoutUnpairedSurrogates(name)))
}

/** The URL for `name`, or null. A resolver is final, and its error stays inside. */
export function socialUrl(settings: Social | null, kind: 'mention' | 'tag', name: string): string | null {
  if (settings === null) return null
  const resolver = kind === 'mention' ? settings.resolveMention : settings.resolveTag
  let url: string | null | undefined
  if (resolver === undefined) url = templateUrl(kind === 'mention' ? settings.mentionUrl : settings.tagUrl, name)
  else {
    const request: SocialRequest = Object.hasOwn(settings, 'context') ? { kind, name, context: settings.context } : { kind, name }
    try {
      url = resolver(request)
    } catch {
      url = null
    }
  }
  return typeof url !== 'string' || url === '' ? null : url
}
