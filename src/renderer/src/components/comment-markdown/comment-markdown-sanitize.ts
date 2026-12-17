import { defaultUrlTransform, type Options as MarkdownOptions } from 'react-markdown'
import { jiraImageReference } from '../../../../shared/jira/jira-attachment-image'

export function isTrustedCompactImageSrc(src: string | undefined): src is string {
  if (!src) {
    return false
  }
  const normalized = src.trim().toLowerCase()
  return (
    jiraImageReference(src) !== null ||
    normalized.startsWith('blob:') ||
    /^data:image\/(?:png|jpe?g|gif|webp);base64,/.test(normalized)
  )
}

type UrlTransform = NonNullable<MarkdownOptions['urlTransform']>

// react-markdown's default keeps only https/irc/mailto/xmpp schemes, so every other scheme's
// href is blanked and app links like steam://store/1355090 render dead. Custom app schemes are
// safe to pass through: the desktop handoff in the main process decides what opens them.
// file: stays out because CommentMarkdown gates it behind its own allowFileUriLinks flag.
// One-letter schemes are Windows drive paths (C:/x.exe), not app links. Orca's own in-app
// protocols (orca-media:, orca-preview:, ...) stay out: no desktop app can open them.
// This transform is the single href gate: the chat sanitize schema leaves href protocol
// checking to it (commentMarkdownChatSanitizeSchema).
const CUSTOM_SCHEME_HREF = /^[a-z][a-z0-9+.-]+:/i
const NON_PASSTHROUGH_SCHEMES =
  /^(?:about|blob|data|file|filesystem|javascript|vbscript|orca-connector-avatar|orca-extension-api|orca-jira-image|orca-media|orca-plugin-frame|orca-plugin-image|orca-preview):/i

export const commentMarkdownUrlTransform: UrlTransform = (value, key, node) => {
  if (key === 'src' && node?.tagName === 'img' && isTrustedCompactImageSrc(value)) {
    return value
  }
  if (key === 'href' && node?.tagName === 'a') {
    const trimmed = value.trim()
    if (CUSTOM_SCHEME_HREF.test(trimmed) && !NON_PASSTHROUGH_SCHEMES.test(trimmed)) {
      return value
    }
  }
  return defaultUrlTransform(value)
}
