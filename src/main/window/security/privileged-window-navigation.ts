import { shell, type WebContents } from 'electron'
import { normalizeExternalBrowserUrl } from '../../../shared/browser/navigation/browser-url'
import { mainProcessState } from '../../startup/main-process-state'
import {
  adoptFloatingDragRow,
  floatingDragRowOpenResponse,
  floatingDragRowSupported
} from '../ownership/floating-drag-row-window'
import { isRendererDocumentNavigation } from './renderer-document-navigation'
import { confirmAppSchemeHandoff } from './app-scheme-handoff'

// Allow only Orca's plain support address (no query string, headers, or other recipients).
const ALLOWED_PRIVILEGED_MAILTO_URLS = new Set(['mailto:help@stably.ai'])

// App schemes like steam://store/1355090 hand off to the desktop like HTTP(S) does. Internal
// schemes stay in the renderer: file:/filesystem: in sandboxed previews and File System Access,
// data:/blob:/about: are renderer-internal, javascript:/vbscript: carry script. mailto: keeps its
// existing allow-list above. Orca's own in-app protocols (orca-media:, orca-preview:, ...) exist
// only inside Orca, so no desktop app could open them. A one-character scheme can be a Windows drive path (C:/x.exe).
const EXPLICIT_SCHEME = /^([a-z][a-z0-9+.-]*):/i
const NON_HANDOFF_SCHEMES =
  /^(?:about|blob|data|file|filesystem|javascript|mailto|vbscript|orca-connector-avatar|orca-extension-api|orca-jira-image|orca-media|orca-plugin-frame|orca-plugin-image|orca-preview):/i

export function classifyPrivilegedExternalUrl(
  rawUrl: string
): { url: string; needsConsent: boolean } | null {
  const trimmed = rawUrl.trim()
  if (ALLOWED_PRIVILEGED_MAILTO_URLS.has(trimmed.toLowerCase())) {
    return { url: trimmed, needsConsent: false }
  }
  const scheme = EXPLICIT_SCHEME.exec(trimmed)?.[1]?.toLowerCase()
  if (scheme && scheme !== 'http' && scheme !== 'https') {
    // The address-bar normalizer can mistake a dotted app scheme for a hostname and port.
    if (scheme.length === 1 || NON_HANDOFF_SCHEMES.test(trimmed)) {
      return null
    }
    return { url: trimmed, needsConsent: true }
  }
  const browserUrl = normalizeExternalBrowserUrl(trimmed)
  return browserUrl === null ? null : { url: browserUrl, needsConsent: false }
}

// A failed dialog, or a link no installed app handles, is not a crash: left unhandled it would be
// recorded as a fatal main-process error. Log it and drop the click.
function logFailedHandoff(error: unknown): void {
  console.warn('[links] external handoff failed:', error)
}

/** Keep remote documents from inheriting an Orca window's privileged preload. */
export function installPrivilegedWindowNavigationPolicy(contents: WebContents): void {
  const handoff = (url: string): void => {
    const target = classifyPrivilegedExternalUrl(url)
    if (!target) {
      return
    }
    if (target.needsConsent) {
      // The first click per scheme asks; the dialog's checkbox remembers the choice after.
      void confirmAppSchemeHandoff({
        contents,
        url: target.url,
        store: mainProcessState.store
      })
        .then((open) => (open ? shell.openExternal(target.url) : undefined))
        .catch(logFailedHandoff)
      return
    }
    void shell.openExternal(target.url).catch(logFailedHandoff)
  }

  contents.setWindowOpenHandler((details) => {
    const floatingRow = floatingDragRowOpenResponse(contents, details)
    if (floatingRow) {
      return floatingRow
    }
    handoff(details.url)
    return { action: 'deny' }
  })

  if (floatingDragRowSupported()) {
    // Every other open is denied above, so any created window is the floating row.
    contents.on('did-create-window', (window, { frameName }) =>
      adoptFloatingDragRow(contents, window, frameName)
    )
  }

  contents.on('will-navigate', (event, url) => {
    // Allow own-document reloads or lazy-chunk recovery silently fails without an unload-prevented signal.
    if (isRendererDocumentNavigation(contents.getURL(), url)) {
      return
    }
    handoff(url)
    event.preventDefault()
  })
}
