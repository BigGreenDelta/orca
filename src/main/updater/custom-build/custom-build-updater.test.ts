import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as AppRelaunch from '../../startup/quit/app-relaunch'
import { quitAttemptCoordinator } from '../../window/quit-attempt-coordinator'
import { customBuildSwitchScript } from './custom-build-switch'
import { CustomBuildUpdater } from './custom-build-updater'

const state = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  return {
    userData: '',
    fileChanged: (): void => {},
    autoUpdater: Object.assign(new EventEmitter(), {
      setFeedURL: vi.fn(),
      checkForUpdates: vi.fn(),
      downloadUpdate: vi.fn(),
      quitAndInstall: vi.fn()
    }),
    app: Object.assign(new EventEmitter(), {
      isPackaged: true,
      getVersion: () => '1.0.0',
      getPath: (): string => ''
    }),
    relaunchApp: vi.fn(),
    quit: vi.fn(async () => {})
  }
})

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: state.app,
    autoUpdater: new EventEmitter(),
    powerMonitor: new EventEmitter()
  }
})
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => state.autoUpdater }))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../../filesystem/directory-entry-watch', () => ({
  watchDirectoryEntries: (_dir: string, _names: string[], onChange: () => void) => {
    state.fileChanged = onChange
  }
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))
vi.mock('../releases/updater-latest-stable-release', () => ({
  fetchLatestStableReleaseTag: async () => ({ tag: officialTag })
}))
vi.mock('../../startup/quit/app-relaunch', async (original) => ({
  ...(await original<typeof AppRelaunch>()),
  relaunchApp: state.relaunchApp,
  quitForRegisteredRelaunch: state.quit
}))

let officialTag: string | null = null
const READY = { version: '1.1.0', state: 'ready', label: 'mine-21', switchCommand: ['/bin/true'] }
const runAutomation =
  vi.fn<
    (id: string) => Promise<{ status: 'dispatched' | 'dispatch_failed'; error: string | null }>
  >()
let dir = ''

function pipelineWrites(record: Record<string, unknown>): void {
  writeFileSync(join(dir, 'status.json'), JSON.stringify(record))
}

function createUpdater(): CustomBuildUpdater {
  const updater = new CustomBuildUpdater()
  updater.setupAutoUpdater(null, {
    getAutomaticUpdateMode: () => 'auto',
    getLastUpdateCheckAt: Date.now,
    runCustomBuildAutomation: runAutomation
  })
  return updater
}

async function offered(): Promise<CustomBuildUpdater> {
  const updater = createUpdater()
  updater.checkForUpdatesFromMenu()
  await vi.waitFor(() => expect(updater.getUpdateStatus().state).not.toBe('checking'))
  return updater
}

async function becomes(updater: CustomBuildUpdater, status: object): Promise<void> {
  await vi.waitFor(() => expect(updater.getUpdateStatus()).toMatchObject(status))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('ORCA_SELF_UPDATE_DISABLED', true)
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
  state.userData = mkdtempSync(join(tmpdir(), 'custom-build-'))
  state.app.getPath = () => state.userData
  officialTag = 'v1.1.0'
  dir = join(state.userData, 'custom-build')
  mkdirSync(dir)
  writeFileSync(join(dir, 'config.json'), '{"automationId":"automation-1"}')
  runAutomation.mockReset().mockResolvedValue({ status: 'dispatched', error: null })
})

afterEach(() => {
  expect(state.autoUpdater.checkForUpdates).not.toHaveBeenCalled()
  expect(state.autoUpdater.downloadUpdate).not.toHaveBeenCalled()
  expect(state.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
  state.app.removeAllListeners()
  state.autoUpdater.removeAllListeners()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  rmSync(state.userData, { recursive: true, force: true })
})

describe('CustomBuildUpdater', () => {
  it('offers a newer official release and starts nothing until it is clicked', async () => {
    const updater = await offered()

    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'available',
      version: '1.1.0',
      customBuild: { phase: 'offer' }
    })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(runAutomation).not.toHaveBeenCalled()
    expect(existsSync(join(dir, 'status.json'))).toBe(false)
  })

  it('reports up to date, and an unreachable release page', async () => {
    officialTag = 'v1.0.0'
    const updater = await offered()
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'not-available' })

    officialTag = null
    updater.checkForUpdatesFromMenu()
    await becomes(updater, { state: 'error', messageCode: 'updateServerUnreachable' })
  })

  it('starts one build however often it is clicked, also after a restart', async () => {
    const updater = await offered()
    updater.downloadUpdate()
    updater.downloadUpdate()
    await vi.waitFor(() => expect(runAutomation).toHaveBeenCalledTimes(1))
    pipelineWrites({ version: '1.1.0', state: 'building', message: 'Merging' })
    updater.downloadUpdate()
    const restarted = await offered()
    restarted.downloadUpdate()
    await vi.advanceTimersByTimeAsync(1_000)
    restarted.downloadUpdate()

    await becomes(restarted, {
      state: 'downloading',
      customBuild: { phase: 'building', message: 'Merging' }
    })
    expect(runAutomation).toHaveBeenCalledExactlyOnceWith('automation-1')
  })

  it.each(['failed', 'needs-you'])('shows a %s build and lets it be requested again', async (s) => {
    const updater = await offered()
    pipelineWrites({ version: '1.1.0', state: s, message: 'Tests failed' })
    state.fileChanged()

    await becomes(updater, {
      state: 'error',
      message: 'Tests failed',
      customBuild: { phase: s }
    })
    updater.downloadUpdate()
    await becomes(updater, { customBuild: { phase: 'building' } })
    await vi.waitFor(() => expect(runAutomation).toHaveBeenCalledTimes(1))
  })

  it('offers the next official release after an older one failed', async () => {
    pipelineWrites({ version: '1.0.5', state: 'failed' })
    const updater = await offered()

    expect(updater.getUpdateStatus()).toMatchObject({ state: 'available', version: '1.1.0' })
  })

  it('says why a build could not start, and can try again', async () => {
    rmSync(join(dir, 'config.json'))
    const updater = await offered()
    updater.downloadUpdate()
    await becomes(updater, { messageCode: 'customBuildNotConfigured' })

    writeFileSync(join(dir, 'config.json'), '{"automationId":"automation-1"}')
    runAutomation.mockResolvedValueOnce({ status: 'dispatch_failed', error: 'Bot is gone' })
    updater.downloadUpdate()
    await becomes(updater, {
      messageCode: 'customBuildStartFailed',
      messageParams: { reason: 'Bot is gone' }
    })

    updater.downloadUpdate()
    await becomes(updater, { customBuild: { phase: 'building' } })
  })

  it('stops waiting for a build that went silent', async () => {
    pipelineWrites({ version: '1.1.0', state: 'building' })
    const updater = await offered()
    expect(updater.getUpdateStatus()).toMatchObject({ customBuild: { phase: 'building' } })

    await vi.advanceTimersByTimeAsync(6 * 3_600_000 + 60_000)
    await becomes(updater, { messageCode: 'customBuildStalled' })
  })

  it('ignores a build this Orca already runs, and one that cannot be switched to', async () => {
    officialTag = 'v1.0.0'
    pipelineWrites({ ...READY, version: '1.0.0' })
    const updater = await offered()
    expect(updater.getUpdateStatus().state).toBe('not-available')
    expect(updater.quitAndInstall('manual').accepted).toBe(false)

    pipelineWrites({ ...READY, switchCommand: ['relative/switch'] })
    state.fileChanged()
    await becomes(updater, { customBuild: { phase: 'failed' } })
    expect(updater.quitAndInstall('manual').accepted).toBe(false)
  })

  it('runs the switch only once the quit can no longer be cancelled', async () => {
    pipelineWrites(READY)
    const updater = await offered()
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'downloaded',
      customBuild: { phase: 'ready', label: 'mine-21' }
    })

    expect(updater.quitAndInstall('manual')).toEqual({ accepted: true })
    expect(updater.quitAndInstall('manual')).toEqual({ accepted: true, deferred: true })
    quitAttemptCoordinator.beginAttempt()
    quitAttemptCoordinator.abortAttempt()
    state.app.emit('will-quit')
    expect(state.relaunchApp).not.toHaveBeenCalled()

    expect(updater.quitAndInstall('manual')).toEqual({ accepted: true })
    state.app.emit('will-quit')
    state.app.emit('will-quit')
    expect(state.relaunchApp).toHaveBeenCalledTimes(1)
  })

  it('offers the switch again after it failed', async () => {
    pipelineWrites(READY)
    writeFileSync(join(dir, 'switch-error'), 'Backup did not verify\n')
    const updater = await offered()

    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'error',
      retryAction: 'install',
      messageParams: { reason: 'Backup did not verify' }
    })
    expect(updater.quitAndInstall('manual').accepted).toBe(true)
  })

  it('requests nothing after a failed switch while no newer release is out', async () => {
    pipelineWrites(READY)
    writeFileSync(join(dir, 'switch-error'), 'Backup did not verify\n')
    const updater = await offered()
    updater.downloadUpdate()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(runAutomation).not.toHaveBeenCalled()
    expect(updater.getUpdateStatus()).toMatchObject({ customBuild: { phase: 'switch-failed' } })
  })

  it('offers and builds a newer release after a failed switch', async () => {
    officialTag = 'v1.2.0'
    pipelineWrites(READY)
    writeFileSync(join(dir, 'switch-error'), 'Built AppImage is missing\n')
    const updater = await offered()

    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'available',
      version: '1.2.0',
      customBuild: { phase: 'offer' }
    })
    expect(updater.quitAndInstall('manual').accepted).toBe(false)
    updater.downloadUpdate()
    await becomes(updater, { version: '1.2.0', customBuild: { phase: 'building' } })
    await vi.waitFor(() => expect(runAutomation).toHaveBeenCalledExactlyOnceWith('automation-1'))
    expect(JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8'))).toEqual({
      version: '1.2.0',
      state: 'requested'
    })
  })

  it('does not carry an old switch error over to the new build', async () => {
    officialTag = 'v1.2.0'
    pipelineWrites(READY)
    writeFileSync(join(dir, 'switch-error'), 'Built AppImage is missing\n')
    const updater = await offered()
    updater.downloadUpdate()
    await vi.waitFor(() => expect(runAutomation).toHaveBeenCalledTimes(1))
    expect(existsSync(join(dir, 'switch-error'))).toBe(false)

    pipelineWrites({ ...READY, version: '1.2.0' })
    state.fileChanged()
    await becomes(updater, { state: 'downloaded', version: '1.2.0' })
    expect(updater.quitAndInstall('manual')).toEqual({ accepted: true })
  })

  it('keeps following the build after one refresh failed', async () => {
    const updater = await offered()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(state.app, 'getVersion').mockImplementationOnce(() => {
      throw new Error('read failed')
    })
    state.fileChanged()
    await vi.waitFor(() => expect(logged).toHaveBeenCalledTimes(1))

    pipelineWrites({ version: '1.1.0', state: 'building' })
    state.fileChanged()
    await becomes(updater, { customBuild: { phase: 'building' } })
  })
})

describe.skipIf(process.platform === 'win32')('customBuildSwitchScript', () => {
  function runSwitch(body: string): { reopened: boolean; told: string; error: string | null } {
    const script = (name: string, text: string): string => {
      const path = join(dir, name)
      writeFileSync(path, `#!/bin/sh\n${text}\n`)
      chmodSync(path, 0o755)
      return path
    }
    script('notify-send', `for last; do :; done; printf %s "$last" > '${dir}/told'`)
    const env = { PATH: `${dir}:/usr/bin:/bin`, ORCA_TERMINAL_HANDLE: 'term', KEPT: 'yes' }
    const result = spawnSync(
      '/bin/sh',
      [
        '-c',
        customBuildSwitchScript({
          dir,
          switchCommand: [script("it's a switch", body), 'two words'],
          reopenCommand: [script('orca', `printf %s "$1" > '${dir}/reopened'`), 'a b'],
          env
        })
      ],
      { env }
    )
    expect(result.status).toBe(0)
    const read = (name: string): string | null =>
      existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : null
    const reopened = read('reopened')
    expect(reopened === null || reopened === 'a b').toBe(true)
    return { reopened: reopened !== null, told: read('told') ?? '', error: read('switch-error') }
  }

  it('leaves the new Orca to a switch that worked', () => {
    writeFileSync(join(dir, 'switch-error'), 'an earlier failure')
    const body = '[ "$1$KEPT" = "two wordsyes" ] && [ -z "$ORCA_TERMINAL_HANDLE" ] || exit 9'
    expect(runSwitch(body)).toEqual({ reopened: false, told: '', error: null })
  })

  it('reopens the previous Orca with the reason when nothing was switched', () => {
    const result = runSwitch('echo "Backup did not verify"; echo; exit 1')
    expect(result).toMatchObject({ reopened: true, error: 'Backup did not verify\n' })
    expect(result.told).toContain('previous Orca is opening again')
  })

  it('never reopens the previous Orca over a finished switch that did not open', () => {
    const result = runSwitch('exit 3')
    expect(result).toMatchObject({ reopened: false, error: null })
    expect(result.told).toContain('Start Orca from the application menu')
  })
})
