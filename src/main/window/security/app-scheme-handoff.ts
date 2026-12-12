// @protected-copy: a plugin language pack must not reword what the person is asked to allow.
import { BrowserWindow, type WebContents } from 'electron'
import { translateMain } from '../../i18n/main-i18n'
import {
  canConfirmInWindow,
  confirmPluginAction
} from '../../plugins/consent/plugin-action-confirmation'
import { truncatedUrl } from '../../plugins/panels/desktop-actions/plugin-external-open-consent'
// oxlint-disable-next-line no-restricted-imports -- the handoff dialog runs in the main process and commits the remembered scheme through the Store, like plugin external-host grants do
import type { Store } from '../../persistence/loading-store/store'

type GrantStore = Pick<Store, 'getSettings' | 'updateSettings'>

function grantedSchemes(store: GrantStore): readonly string[] {
  const grants = store.getSettings().appSchemeHandoffGrants
  return Array.isArray(grants) ? grants : []
}

function rememberScheme(store: GrantStore, scheme: string): void {
  const grants = new Set([...grantedSchemes(store), scheme])
  store.updateSettings({ appSchemeHandoffGrants: [...grants] })
}

/** Lowercased `steam:` form of a URL's scheme, or null when it does not parse. */
function schemeOf(url: string): string | null {
  try {
    return new URL(url).protocol.toLowerCase()
  } catch {
    return null
  }
}

type HandoffRequest = {
  contents: WebContents
  url: string
  store: GrantStore | null
}

// One open question per scheme. A second click while it is open (a double-click lands before
// the dialog attaches) waits for it but never opens: the person answered about the first link,
// and a second Open would launch the app twice.
const pendingQuestions = new Map<string, Promise<boolean>>()

/**
 * A custom app scheme link (steam://store/1355090) leaves Orca on the person's first click per
 * scheme: they confirm the handoff, optionally ticking "remember my choice" so later clicks hand
 * off silently. With no visible window to confirm in, nothing is handed off (the same rule plugin
 * external opens follow), and a click then does nothing rather than opening unasked.
 */
export function confirmAppSchemeHandoff(input: HandoffRequest): Promise<boolean> {
  const scheme = schemeOf(input.url)
  if (input.store !== null && scheme !== null && grantedSchemes(input.store).includes(scheme)) {
    return Promise.resolve(true)
  }
  const key = scheme ?? input.url
  const pending = pendingQuestions.get(key)
  if (pending) {
    return pending.then(() => false)
  }
  const question = askAppSchemeHandoff(input, scheme).finally(() => {
    pendingQuestions.delete(key)
  })
  pendingQuestions.set(key, question)
  return question
}

async function askAppSchemeHandoff(input: HandoffRequest, scheme: string | null): Promise<boolean> {
  // The message names the scheme without its colon ("Open this steam link outside Orca?"); the
  // URL itself goes in the detail line, truncated, as the plugin external-open consent does.
  const displayScheme = scheme?.slice(0, -1) ?? truncatedUrl(input.url)
  const window = BrowserWindow.fromWebContents(input.contents)
  if (!canConfirmInWindow(window)) {
    return false
  }
  const { answer, remember } = await confirmPluginAction(window, {
    confirmLabel: translateMain('links.appSchemeHandoff.open', 'Open'),
    cancelLabel: translateMain('links.appSchemeHandoff.cancel', 'Cancel'),
    message: translateMain(
      'links.appSchemeHandoff.message',
      'Open this {{scheme}} link outside Orca?',
      {
        scheme: displayScheme
      }
    ),
    detail: truncatedUrl(input.url),
    checkboxLabel: translateMain(
      'links.appSchemeHandoff.alwaysOpen',
      'Always open {{scheme}} links without asking',
      { scheme: displayScheme }
    )
  })
  if (answer !== 'allowed') {
    return false
  }
  if (remember && input.store !== null && scheme !== null) {
    rememberScheme(input.store, scheme)
  }
  return true
}
