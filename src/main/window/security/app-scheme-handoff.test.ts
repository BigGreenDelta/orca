import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, MessageBoxOptions, MessageBoxReturnValue, WebContents } from 'electron'
import { BrowserWindow as BrowserWindowModule, dialog } from 'electron'

import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { Store } from '../../persistence/loading-store/store'
import { confirmAppSchemeHandoff } from './app-scheme-handoff'

vi.mock('electron', () => ({
  app: { isReady: () => true },
  BrowserWindow: { fromWebContents: vi.fn() },
  dialog: { showMessageBox: vi.fn() }
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked BrowserWindow lookup never reads from this WebContents token.
const contents = {} as WebContents

function visibleWindow(): BrowserWindow {
  const window: Pick<BrowserWindow, 'isDestroyed' | 'isVisible' | 'isMinimized'> = {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: confirmation reads only these visibility methods and passes the window to a mocked dialog.
  return window as BrowserWindow
}

function fakeStore(grants: string[] | undefined): Pick<Store, 'getSettings' | 'updateSettings'> {
  let settings: GlobalSettings = {
    ...getDefaultSettings('/home'),
    appSchemeHandoffGrants: grants
  }
  return {
    getSettings: () => settings,
    updateSettings: (patch) => {
      settings = { ...settings, ...patch }
      return settings
    }
  }
}

const steamUrl = 'steam://store/1355090'
const showMessageBox = vi.mocked<
  (window: BrowserWindow, options: MessageBoxOptions) => Promise<MessageBoxReturnValue>
>(dialog.showMessageBox)

beforeEach(() => {
  vi.mocked(BrowserWindowModule.fromWebContents).mockReset()
  showMessageBox.mockReset()
  vi.mocked(BrowserWindowModule.fromWebContents).mockReturnValue(visibleWindow())
  showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: false })
})

describe('confirmAppSchemeHandoff', () => {
  it('hands off a remembered scheme without asking', async () => {
    const open = await confirmAppSchemeHandoff({
      contents,
      url: steamUrl,
      store: fakeStore(['steam:'])
    })
    expect(open).toBe(true)
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
  })

  it('asks on the first click per scheme and opens when allowed', async () => {
    const store = fakeStore(undefined)
    const open = await confirmAppSchemeHandoff({ contents, url: steamUrl, store })
    expect(open).toBe(true)
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1)
    expect(store.getSettings().appSchemeHandoffGrants).toBeUndefined()
  })

  it('names the scheme in the message and puts the URL in the detail', async () => {
    await confirmAppSchemeHandoff({ contents, url: steamUrl, store: fakeStore(undefined) })
    expect(dialog.showMessageBox).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        message: 'Open this steam link outside Orca?',
        detail: steamUrl,
        checkboxLabel: 'Always open steam links without asking'
      })
    )
  })

  it('truncates a long URL in the detail', async () => {
    const longUrl = `steam://store/1355090?q=${'x'.repeat(1000)}`
    await confirmAppSchemeHandoff({ contents, url: longUrl, store: fakeStore(undefined) })
    expect(dialog.showMessageBox).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        message: 'Open this steam link outside Orca?',
        // truncatedUrl keeps 299 characters and an ellipsis: 300 in all.
        detail: `${longUrl.slice(0, 299)}…`
      })
    )
  })

  it('remembers the scheme when the checkbox is ticked', async () => {
    showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: true })
    const store = fakeStore(undefined)
    const open = await confirmAppSchemeHandoff({ contents, url: steamUrl, store })
    expect(open).toBe(true)
    expect(store.getSettings().appSchemeHandoffGrants).toEqual(['steam:'])
  })

  it('keeps an existing grant when remembering another scheme', async () => {
    showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: true })
    const store = fakeStore(['steam:'])
    const open = await confirmAppSchemeHandoff({
      contents,
      url: 'vorpx://launch/game',
      store
    })
    expect(open).toBe(true)
    expect(store.getSettings().appSchemeHandoffGrants).toEqual(['steam:', 'vorpx:'])
  })

  it.each(['Cancel', 'dismissal'])(
    'asks again after %s with the checkbox checked',
    async (action) => {
      showMessageBox.mockImplementationOnce(async (_window, options) => ({
        response: action === 'Cancel' ? 1 : (options.cancelId ?? 0),
        checkboxChecked: true
      }))
      const store = fakeStore(undefined)
      const request = { contents, url: steamUrl, store }
      expect(await confirmAppSchemeHandoff(request)).toBe(false)
      expect(store.getSettings().appSchemeHandoffGrants).toBeUndefined()
      expect(await confirmAppSchemeHandoff(request)).toBe(true)
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(2)
    }
  )

  it('offers only one-time approval when the scheme has to be shortened', async () => {
    const prefix = 'a'.repeat(30)
    const suffix = 'z'.repeat(31)
    const scheme = `${prefix}${'x'.repeat(1000)}${suffix}:`
    const request = { contents, url: `${scheme}//store/1355090`, store: fakeStore(undefined) }
    showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: true })

    expect(await confirmAppSchemeHandoff(request)).toBe(true)
    expect(dialog.showMessageBox).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ message: `Open this ${prefix}...${suffix} link outside Orca?` })
    )
    expect(showMessageBox.mock.lastCall?.[1]).not.toHaveProperty('checkboxLabel')
    expect(request.store.getSettings().appSchemeHandoffGrants).toBeUndefined()
  })

  it('does not open when no visible window can ask', async () => {
    vi.mocked(BrowserWindowModule.fromWebContents).mockReturnValue(null)
    const open = await confirmAppSchemeHandoff({
      contents,
      url: steamUrl,
      store: fakeStore(undefined)
    })
    expect(open).toBe(false)
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
  })

  it('asks once for two rapid clicks on the same scheme and opens only the first', async () => {
    let answer: (value: { response: number; checkboxChecked: boolean }) => void = () => {}
    showMessageBox.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      })
    )
    const store = fakeStore(undefined)
    const first = confirmAppSchemeHandoff({ contents, url: steamUrl, store })
    const second = confirmAppSchemeHandoff({ contents, url: 'steam://store/1', store })
    await Promise.resolve()
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1)
    answer({ response: 0, checkboxChecked: false })
    expect(await first).toBe(true)
    expect(await second).toBe(false)
  })

  it('asks separately for rapid clicks on different schemes', async () => {
    const store = fakeStore(undefined)
    const opens = await Promise.all([
      confirmAppSchemeHandoff({ contents, url: steamUrl, store }),
      confirmAppSchemeHandoff({ contents, url: 'vorpx://launch/game', store })
    ])
    expect(opens).toEqual([true, true])
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2)
  })

  it('asks again once the earlier question settles', async () => {
    const store = fakeStore(undefined)
    await confirmAppSchemeHandoff({ contents, url: steamUrl, store })
    await confirmAppSchemeHandoff({ contents, url: steamUrl, store })
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2)
  })

  it('still asks before settings load, and remembers nothing', async () => {
    showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: true })
    expect(await confirmAppSchemeHandoff({ contents, url: steamUrl, store: null })).toBe(true)
    // The tick had nowhere to go, so the next click asks again.
    expect(await confirmAppSchemeHandoff({ contents, url: steamUrl, store: null })).toBe(true)
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2)
  })
})
