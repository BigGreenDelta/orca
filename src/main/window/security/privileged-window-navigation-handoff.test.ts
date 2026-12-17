import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { shell } from 'electron'

import { confirmAppSchemeHandoff } from './app-scheme-handoff'
import { installPrivilegedWindowNavigationPolicy } from './privileged-window-navigation'

const store = vi.hoisted(() => ({ getSettings: vi.fn(), updateSettings: vi.fn() }))

vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }))
vi.mock('./app-scheme-handoff', () => ({ confirmAppSchemeHandoff: vi.fn() }))
vi.mock('../../startup/main-process-state', () => ({ mainProcessState: { store } }))

type WindowOpenHandler = (details: { url: string }) => { action: string }
type NavigateListener = (event: { preventDefault: () => void }, url: string) => void

function installOnFakeContents(): {
  contents: WebContents
  openWindow: WindowOpenHandler
  navigate: NavigateListener
} {
  let openWindow: WindowOpenHandler = () => ({ action: 'none' })
  let navigate: NavigateListener = () => {}
  const fakeContents = {
    getURL: () => 'file:///app/out/renderer/index.html',
    setWindowOpenHandler: (handler: WindowOpenHandler) => {
      openWindow = handler
    },
    on: (event: string, listener: NavigateListener) => {
      if (event === 'will-navigate') {
        navigate = listener
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the policy uses only these navigation methods and the mocked consent function never reads the contents.
  const contents = fakeContents as unknown as WebContents
  installPrivilegedWindowNavigationPolicy(contents)
  return { contents, openWindow, navigate }
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.mocked(shell.openExternal).mockReset()
  vi.mocked(shell.openExternal).mockResolvedValue(undefined)
  vi.mocked(confirmAppSchemeHandoff).mockReset()
  vi.mocked(confirmAppSchemeHandoff).mockResolvedValue(true)
})

describe('installPrivilegedWindowNavigationPolicy app-scheme handoff', () => {
  it('denies the window and opens a custom scheme only after consent', async () => {
    const { contents, openWindow } = installOnFakeContents()
    expect(openWindow({ url: 'steam://store/1355090' })).toEqual({ action: 'deny' })
    expect(confirmAppSchemeHandoff).toHaveBeenCalledWith({
      contents,
      url: 'steam://store/1355090',
      store
    })
    await settle()
    expect(shell.openExternal).toHaveBeenCalledWith('steam://store/1355090')
  })

  it('does not open a custom scheme the person declines', async () => {
    vi.mocked(confirmAppSchemeHandoff).mockResolvedValue(false)
    const { openWindow } = installOnFakeContents()
    expect(openWindow({ url: 'steam://store/1355090' })).toEqual({ action: 'deny' })
    await settle()
    expect(shell.openExternal).not.toHaveBeenCalled()
  })

  it('opens HTTPS and the support mailto without asking', async () => {
    const { openWindow } = installOnFakeContents()
    expect(openWindow({ url: 'https://example.com/' })).toEqual({ action: 'deny' })
    expect(openWindow({ url: 'mailto:help@stably.ai' })).toEqual({ action: 'deny' })
    await settle()
    expect(confirmAppSchemeHandoff).not.toHaveBeenCalled()
    expect(shell.openExternal).toHaveBeenCalledWith('https://example.com/')
    expect(shell.openExternal).toHaveBeenCalledWith('mailto:help@stably.ai')
  })

  it('routes a custom-scheme navigation through consent and cancels it', async () => {
    const { navigate } = installOnFakeContents()
    const preventDefault = vi.fn()
    navigate({ preventDefault }, 'steam://store/1355090')
    expect(preventDefault).toHaveBeenCalled()
    expect(confirmAppSchemeHandoff).toHaveBeenCalledTimes(1)
    await settle()
    expect(shell.openExternal).toHaveBeenCalledWith('steam://store/1355090')
  })

  it('swallows a failed dialog or a failed open instead of rejecting unhandled', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { openWindow } = installOnFakeContents()
    vi.mocked(confirmAppSchemeHandoff).mockRejectedValueOnce(new Error('window gone'))
    openWindow({ url: 'steam://store/1355090' })
    vi.mocked(shell.openExternal).mockRejectedValueOnce(new Error('no app for scheme'))
    openWindow({ url: 'zoommtg://join' })
    vi.mocked(shell.openExternal).mockRejectedValueOnce(new Error('no browser'))
    openWindow({ url: 'https://example.com/' })
    await settle()
    expect(warn).toHaveBeenCalledTimes(3)
    warn.mockRestore()
  })
})
