import { shell, type WebContents } from 'electron'
import { normalizeExternalBrowserUrl } from '../../../shared/browser/navigation/browser-url'
import { isRendererDocumentNavigation } from './renderer-document-navigation'

// Allow only Orca's plain support address (no query string, headers, or other recipients).
const ALLOWED_PRIVILEGED_MAILTO_URLS = new Set(['mailto:help@stably.ai'])

// App schemes like steam://store/1355090 hand off to the desktop like HTTP(S) does. Internal
// schemes stay in the renderer: file: in sandboxed previews, data:/blob:/about: are renderer-
// internal, javascript:/vbscript: carry script. mailto: keeps its existing allow-list above.
// Two-letter minimum: a one-letter scheme is a Windows drive path (C:/x.exe), which
// shell.openExternal would launch.
const CUSTOM_SCHEME_URL = /^[a-z][a-z0-9+.-]+:/i
const NON_HANDOFF_SCHEMES = /^(?:about|blob|data|file|javascript|mailto|vbscript):/i

export function normalizePrivilegedExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (ALLOWED_PRIVILEGED_MAILTO_URLS.has(trimmed.toLowerCase())) {
    return trimmed
  }
  const browserUrl = normalizeExternalBrowserUrl(rawUrl)
  if (browserUrl !== null) {
    return browserUrl
  }
  if (CUSTOM_SCHEME_URL.test(trimmed) && !NON_HANDOFF_SCHEMES.test(trimmed)) {
    return trimmed
  }
  return null
}

/** Keep remote documents from inheriting an Orca window's privileged preload. */
export function installPrivilegedWindowNavigationPolicy(contents: WebContents): void {
  contents.setWindowOpenHandler(({ url }) => {
    const externalUrl = normalizePrivilegedExternalUrl(url)
    if (externalUrl) {
      void shell.openExternal(externalUrl)
    }
    return { action: 'deny' }
  })

  contents.on('will-navigate', (event, url) => {
    // Allow own-document reloads or lazy-chunk recovery silently fails without an unload-prevented signal.
    if (isRendererDocumentNavigation(contents.getURL(), url)) {
      return
    }
    const externalUrl = normalizePrivilegedExternalUrl(url)
    if (externalUrl) {
      void shell.openExternal(externalUrl)
    }
    event.preventDefault()
  })
}
