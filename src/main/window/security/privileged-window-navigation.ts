import { shell, type WebContents } from 'electron'
import { normalizeExternalBrowserUrl } from '../../../shared/browser/navigation/browser-url'
import { mainProcessState } from '../../startup/main-process-state'
import { isRendererDocumentNavigation } from './renderer-document-navigation'
import { confirmAppSchemeHandoff } from './app-scheme-handoff'

// Allow only Orca's plain support address (no query string, headers, or other recipients).
const ALLOWED_PRIVILEGED_MAILTO_URLS = new Set(['mailto:help@stably.ai'])

// App schemes like steam://store/1355090 hand off to the desktop like HTTP(S) does. Internal
// schemes stay in the renderer: file:/filesystem: in sandboxed previews and File System Access,
// data:/blob:/about: are renderer-internal, javascript:/vbscript: carry script. mailto: keeps its
// existing allow-list above. Orca's own in-app protocols (orca-media:, orca-preview:, ...) exist
// only inside Orca, so no desktop app could open them. Two-letter minimum: a one-letter scheme
// is a Windows drive path (C:/x.exe), which shell.openExternal would launch.
const CUSTOM_SCHEME_URL = /^[a-z][a-z0-9+.-]+:/i
const NON_HANDOFF_SCHEMES =
  /^(?:about|blob|data|file|filesystem|javascript|mailto|vbscript|orca-connector-avatar|orca-extension-api|orca-jira-image|orca-media|orca-plugin-frame|orca-plugin-image|orca-preview):/i

export function normalizePrivilegedExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (ALLOWED_PRIVILEGED_MAILTO_URLS.has(trimmed.toLowerCase())) {
    return trimmed
  }
  const browserUrl = normalizeExternalBrowserUrl(rawUrl)
  if (browserUrl !== null) {
    return browserUrl
  }
  if (isCustomAppSchemeUrl(trimmed)) {
    return trimmed
  }
  return null
}

/** True for app schemes (steam://) that hand off to the desktop, as opposed to HTTP(S), the
 *  renderer-internal schemes and script schemes that never leave the window. */
export function isCustomAppSchemeUrl(url: string): boolean {
  return (
    CUSTOM_SCHEME_URL.test(url) &&
    !NON_HANDOFF_SCHEMES.test(url) &&
    normalizeExternalBrowserUrl(url) === null
  )
}

// A failed dialog, or a link no installed app handles, is not a crash: left unhandled it would be
// recorded as a fatal main-process error. Log it and drop the click.
function logFailedHandoff(error: unknown): void {
  console.warn('[links] external handoff failed:', error)
}

/** Keep remote documents from inheriting an Orca window's privileged preload. */
export function installPrivilegedWindowNavigationPolicy(contents: WebContents): void {
  const handoff = (url: string): void => {
    const externalUrl = normalizePrivilegedExternalUrl(url)
    if (!externalUrl) {
      return
    }
    if (isCustomAppSchemeUrl(externalUrl)) {
      // The first click per scheme asks; the dialog's checkbox remembers the choice after.
      void confirmAppSchemeHandoff({
        contents,
        url: externalUrl,
        store: mainProcessState.store
      })
        .then((open) => (open ? shell.openExternal(externalUrl) : undefined))
        .catch(logFailedHandoff)
      return
    }
    void shell.openExternal(externalUrl).catch(logFailedHandoff)
  }

  contents.setWindowOpenHandler(({ url }) => {
    handoff(url)
    return { action: 'deny' }
  })

  contents.on('will-navigate', (event, url) => {
    // Allow own-document reloads or lazy-chunk recovery silently fails without an unload-prevented signal.
    if (isRendererDocumentNavigation(contents.getURL(), url)) {
      return
    }
    handoff(url)
    event.preventDefault()
  })
}
