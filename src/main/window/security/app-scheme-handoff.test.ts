import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, WebContents } from 'electron'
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

const contents = {} as WebContents

function visibleWindow(): BrowserWindow {
  return {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false
  } as unknown as BrowserWindow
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

beforeEach(() => {
  vi.mocked(BrowserWindowModule.fromWebContents).mockReset()
  vi.mocked(dialog.showMessageBox).mockReset()
  vi.mocked(BrowserWindowModule.fromWebContents).mockReturnValue(visibleWindow())
  vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 0, checkboxChecked: false })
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

  it('remembers the scheme when the checkbox is ticked', async () => {
    vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 0, checkboxChecked: true })
    const store = fakeStore(undefined)
    const open = await confirmAppSchemeHandoff({ contents, url: steamUrl, store })
    expect(open).toBe(true)
    expect(store.getSettings().appSchemeHandoffGrants).toEqual(['steam:'])
  })

  it('keeps an existing grant when remembering another scheme', async () => {
    vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 0, checkboxChecked: true })
    const store = fakeStore(['steam:'])
    const open = await confirmAppSchemeHandoff({
      contents,
      url: 'vorpx://launch/game',
      store
    })
    expect(open).toBe(true)
    expect(store.getSettings().appSchemeHandoffGrants).toEqual(['steam:', 'vorpx:'])
  })

  it('does not open when the person cancels', async () => {
    vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 1, checkboxChecked: false })
    const open = await confirmAppSchemeHandoff({
      contents,
      url: steamUrl,
      store: fakeStore(undefined)
    })
    expect(open).toBe(false)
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

  it('still asks before settings load, and remembers nothing', async () => {
    const open = await confirmAppSchemeHandoff({ contents, url: steamUrl, store: null })
    expect(open).toBe(true)
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1)
  })
})
