import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as PrereleaseFeed from '../releases/updater-prerelease-feed'
import { UpdaterSetup } from './updater-setup'

const { autoUpdater, nativeUpdater } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  return {
    autoUpdater: Object.assign(new EventEmitter(), {
      autoInstallOnAppQuit: true,
      setFeedURL: vi.fn(),
      checkForUpdates: vi.fn<() => Promise<unknown>>(),
      downloadUpdate: vi.fn(async () => []),
      quitAndInstall: vi.fn()
    }),
    nativeUpdater: new EventEmitter()
  }
})

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => '1.0.0' }),
  autoUpdater: nativeUpdater,
  powerMonitor: new EventEmitter()
}))
vi.mock('./electron-updater-proxy-session')
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => autoUpdater }))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => 'non-root',
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: async () => false
}))
vi.mock('../linux-package/appimage-runtime-identity', () => ({
  hasAppImagePathEnvironment: () => true
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('../releases/updater-prerelease-feed', async (original) => ({
  ...(await original<typeof PrereleaseFeed>()),
  fetchNewerReleaseTagsWithReadiness: async () => ({ state: 'ready', tags: ['v1.1.0'] })
}))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

function createUpdater(mode: 'auto' | 'notify', selfUpdateDisabled: boolean): UpdaterSetup {
  vi.stubGlobal('ORCA_SELF_UPDATE_DISABLED', selfUpdateDisabled)
  const updater = new UpdaterSetup()
  updater.setupAutoUpdater(null, {
    getAutomaticUpdateMode: () => mode,
    getLastUpdateCheckAt: Date.now
  })
  return updater
}

const entryPoints: { name: string; check: (updater: UpdaterSetup) => void }[] = [
  { name: 'a background check', check: (updater) => updater.checkForUpdates() },
  { name: 'a menu or Settings check', check: (updater) => updater.checkForUpdatesFromMenu() },
  {
    name: 'a pinned release',
    check: (updater) => updater.checkForUpdatesFromMenu({ channel: 'stable', targetTag: 'v1.1.0' })
  },
  {
    name: 'a local build pick',
    check: (updater) => updater.checkForUpdatesFromMenu({ localBuild: true })
  }
]

describe('a build with self-update disabled', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    autoUpdater.removeAllListeners()
    nativeUpdater.removeAllListeners()
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.downloadUpdate.mockClear()
    autoUpdater.quitAndInstall.mockClear()
    autoUpdater.checkForUpdates.mockReset().mockImplementation(async () => {
      autoUpdater.emit('checking-for-update')
      autoUpdater.emit('update-available', { version: '1.1.0' })
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it.each(entryPoints)('never offers or installs a release from $name', async ({ check }) => {
    const updater = createUpdater('auto', true)

    check(updater)
    await vi.advanceTimersByTimeAsync(1000)
    updater.downloadUpdate()
    await vi.advanceTimersByTimeAsync(1000)

    expect(updater.getUpdateStatus().state).toBe('not-available')
    expect(updater.quitAndInstall('manual').accepted).toBe(false)
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled()
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    expect(autoUpdater.autoInstallOnAppQuit).toBe(false)
  })

  it('refuses a paired client that asks it to update', () => {
    const updater = createUpdater('notify', true)

    expect(updater.getRemoteServerUpdateSupport().automatic).toBe(false)
    expect(() => updater.checkForRemoteServerUpdate('runtime-1')).toThrow(
      'remote_update_manual_required'
    )
  })

  it('leaves other packaged builds updating as before', async () => {
    const updater = createUpdater('notify', false)

    expect(updater.getRemoteServerUpdateSupport().automatic).toBe(true)
    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(1000)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'available', version: '1.1.0' })
    expect(autoUpdater.autoInstallOnAppQuit).toBe(true)
    updater.downloadUpdate()
    await vi.advanceTimersByTimeAsync(0)
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
  })
})
