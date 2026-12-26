import { join } from 'node:path'
import { app } from 'electron'
import type { BrowserWindow } from 'electron'
import { errorMessage } from '../../../shared/errors/error-message'
import { normalizeTagToVersion } from '../../../shared/updater/release-channel'
import type {
  InstallReadiness,
  QuitAndInstallAdmission,
  UpdateStatus
} from '../../../shared/updater/update-status-types'
import {
  updaterCodedMessage,
  type UpdaterCodedMessage
} from '../../../shared/updater/updater-failure-copy'
import {
  quitForRegisteredRelaunch,
  relaunchApp,
  relaunchAppIfPossible
} from '../../startup/quit/app-relaunch'
import { quitAttemptCoordinator } from '../../window/quit-attempt-coordinator'
import { UpdaterSetup, type UpdaterSetupOptions } from '../lifecycle/updater-setup'
import {
  AUTO_UPDATE_CHECK_INTERVAL_MS,
  AUTO_UPDATE_RETRY_INTERVAL_MS,
  type UpdateInstallTrigger
} from '../lifecycle/updater-state'
import { compareVersions } from '../releases/updater-fallback'
import { fetchLatestStableReleaseTag } from '../releases/updater-latest-stable-release'
import {
  createCustomBuildFiles,
  type CustomBuildFiles,
  type CustomBuildRecord
} from './custom-build-files'
import {
  customBuildUpdateStatus,
  requestableVersion,
  stallsAt,
  type CustomBuildSnapshot
} from './custom-build-status'
import { customBuildSwitchScript } from './custom-build-switch'

/**
 * The updater of a custom build. It only reads the newest official version number; "download" asks
 * the configured automation for a build, and "install" switches to the build that made.
 */
// class-chain-ok: replaces the official updater in custom builds
export class CustomBuildUpdater extends UpdaterSetup {
  private filesInUse: CustomBuildFiles | null = null
  private runAutomation: UpdaterSetupOptions['runCustomBuildAutomation']
  private officialVersion: string | null = null
  private startFailure: UpdaterCodedMessage | null = null
  private releaseCheckRunning = false
  private releaseCheckUserInitiated = false
  private record: CustomBuildRecord | null = null
  private switchError: string | null = null
  private reading: Promise<void> = Promise.resolve()
  private stallTimer: ReturnType<typeof setTimeout> | null = null
  private watching = false
  private requestRunning = false
  /** Withdraws a requested switch; set from the click until the quit is cancelled. */
  private pendingSwitch: (() => void) | null = null

  override setupAutoUpdater(mainWindow: BrowserWindow | null, opts?: UpdaterSetupOptions): void {
    this.runAutomation = opts?.runCustomBuildAutomation ?? this.runAutomation
    super.setupAutoUpdater(mainWindow, opts)
    void this.refresh()
    if (this.watching) {
      return
    }
    this.watching = true
    app.on('browser-window-focus', () => void this.refresh())
    void this.files()
      .watch(() => void this.refresh())
      .catch((error: unknown) => console.warn('[updater] cannot watch the build status:', error))
  }

  override checkForUpdatesFromMenu(): void {
    this.checkOfficialRelease(true)
  }

  protected override customCheck(): () => boolean {
    return () => this.checkOfficialRelease(false)
  }

  override downloadUpdate(): void {
    if (this.requestRunning || this.pendingSwitch) {
      return
    }
    this.requestRunning = true
    void this.requestBuild().finally(() => {
      this.requestRunning = false
    })
  }

  override getInstallReadiness(expectedVersion?: string): InstallReadiness {
    if (this.pendingSwitch) {
      return { ok: false, reason: 'busy' }
    }
    const status = customBuildUpdateStatus(this.snapshot())
    return this.isSwitchable(status) &&
      (expectedVersion === undefined || expectedVersion === status.version)
      ? { ok: true }
      : { ok: false, reason: 'version-mismatch' }
  }

  override quitAndInstall(trigger: UpdateInstallTrigger): QuitAndInstallAdmission {
    if (trigger !== 'manual' || process.platform !== 'linux') {
      return { accepted: false, reason: 'unsupported-install' }
    }
    if (this.pendingSwitch) {
      return { accepted: true, deferred: true }
    }
    if (!this.getInstallReadiness().ok || !this.record?.switchCommand) {
      return { accepted: false, reason: 'version-mismatch' }
    }
    const script = customBuildSwitchScript({
      dir: this.files().dir,
      switchCommand: this.record.switchCommand,
      reopenCommand: [process.env.APPIMAGE || process.execPath, ...process.argv.slice(1)],
      env: process.env
    })
    // Registered only when nothing can cancel the quit any more, so a cancelled restart leaves no switch behind.
    const startSwitch = (): void => this.startSwitch(script)
    app.once('will-quit', startSwitch)
    const stopWatchingQuit = quitAttemptCoordinator.registerParticipant({
      onQuitAttemptAborted: () => this.cancelSwitch()
    })
    this.pendingSwitch = () => {
      app.removeListener('will-quit', startSwitch)
      stopWatchingQuit()
    }
    void quitForRegisteredRelaunch().catch((error: unknown) => {
      console.error('[updater] restart for the new build did not start:', error)
      this.cancelSwitch()
    })
    return { accepted: true }
  }

  private cancelSwitch(): void {
    this.pendingSwitch?.()
    this.pendingSwitch = null
    this.updater.status.notifyWindow('updater:quitAndInstallAborted')
  }

  private startSwitch(script: string): void {
    try {
      relaunchApp('custom-build-switch', undefined, {
        execPath: '/bin/sh',
        args: ['-c', script, 'orca-build-switch']
      })
    } catch (error) {
      void this.files().writeSwitchError(errorMessage(error)).catch(console.error)
      relaunchAppIfPossible('custom-build-switch')
    }
  }

  private files(): CustomBuildFiles {
    this.filesInUse ??= createCustomBuildFiles(join(app.getPath('userData'), 'custom-build'))
    return this.filesInUse
  }

  private snapshot(): CustomBuildSnapshot {
    return {
      currentVersion: app.getVersion(),
      officialVersion: this.officialVersion,
      record: this.record,
      startFailure: this.startFailure,
      switchError: this.switchError,
      now: Date.now()
    }
  }

  private isSwitchable(
    status: UpdateStatus | null
  ): status is Extract<UpdateStatus, { state: 'downloaded' | 'error' }> {
    return (
      status?.state === 'downloaded' ||
      (status?.state === 'error' && status.retryAction === 'install')
    )
  }

  /** Reads run one after another, so an older answer never replaces a newer one. */
  private refresh(): Promise<void> {
    this.reading = this.reading
      .then(async () => {
        const { record, switchError } = await this.files().read()
        this.record = record
        this.switchError = switchError
        this.watchForStall()
        this.publishBuildStatus()
      })
      // One failed read must not stop the later ones.
      .catch((error: unknown) => console.error('[updater] cannot read the build status:', error))
    return this.reading
  }

  private watchForStall(): void {
    clearTimeout(this.stallTimer ?? undefined)
    const deadline = stallsAt(this.record)
    if (deadline !== null && deadline > Date.now()) {
      // Rereading arms the timer again, should it fire a moment early.
      this.stallTimer = setTimeout(() => void this.refresh(), Math.ceil(deadline - Date.now()))
      this.stallTimer.unref?.()
    }
  }

  /** Shows what the files say; returns false when they offer nothing. */
  private publishBuildStatus(): boolean {
    const status = customBuildUpdateStatus(this.snapshot())
    if (status && !(this.releaseCheckRunning && this.releaseCheckUserInitiated)) {
      this.updater.status.send(status)
    } else if (!status && this.updater.status.current.customBuild) {
      this.updater.status.send({ state: 'not-available' })
    }
    return status !== null
  }

  private async requestBuild(): Promise<void> {
    await this.refresh()
    const version = requestableVersion(this.snapshot())
    if (!version) {
      return
    }
    const files = this.files()
    this.startFailure = null
    this.officialVersion = version
    try {
      const automationId = await files.readAutomationId()
      if (!automationId || !this.runAutomation) {
        await files.clearRequest()
        this.failRequest(
          updaterCodedMessage('customBuildNotConfigured', { path: files.configPath })
        )
        return
      }
      await files.clearSwitchError()
      await files.writeRequest(version)
      // An offer hidden earlier must not hide the build the user asked for.
      this.updater.status.notifyWindow('updater:clearDismissal')
      await this.refresh()
      const run = await this.runAutomation(automationId)
      if (run.status === 'dispatch_failed' || run.status.startsWith('skipped_')) {
        throw new Error(run.error ?? run.status)
      }
    } catch (error) {
      await files.clearRequest().catch(console.error)
      this.failRequest(
        updaterCodedMessage('customBuildStartFailed', { reason: errorMessage(error) })
      )
    }
  }

  private failRequest(failure: UpdaterCodedMessage): void {
    this.startFailure = failure
    void this.refresh()
  }

  private checkOfficialRelease(userInitiated: boolean): boolean {
    if (this.pendingSwitch) {
      return false
    }
    if (userInitiated) {
      this.releaseCheckUserInitiated = true
      this.updater.status.send({ state: 'checking', userInitiated: true })
    }
    if (!this.releaseCheckRunning) {
      this.releaseCheckRunning = true
      void this.readOfficialRelease()
    }
    return true
  }

  private async readOfficialRelease(): Promise<void> {
    // Only the version number matters here, so neither the release files nor their protocol are probed.
    const { tag } = await fetchLatestStableReleaseTag(app.getVersion(), undefined, {
      probeTagReadiness: async () => ({ readiness: 'ready', daemonProtocolVersion: null }),
      skipDaemonProtocolHold: true
    })
    const userInitiated = this.releaseCheckUserInitiated
    this.releaseCheckRunning = false
    this.releaseCheckUserInitiated = false
    if (tag) {
      const version = normalizeTagToVersion(tag)
      if (version !== this.officialVersion) {
        this.startFailure = null
      }
      this.officialVersion = compareVersions(version, app.getVersion()) > 0 ? version : null
      this.updater.schedule.recordCompletedCheck()
    }
    await this.refresh()
    this.updater.schedule.scheduleIn(
      tag ? AUTO_UPDATE_CHECK_INTERVAL_MS : AUTO_UPDATE_RETRY_INTERVAL_MS
    )
    if (this.publishBuildStatus() || (!tag && !userInitiated)) {
      return
    }
    this.updater.status.send(
      tag
        ? { state: 'not-available', userInitiated }
        : { state: 'error', ...updaterCodedMessage('updateServerUnreachable'), userInitiated }
    )
  }
}
