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
import { createCustomBuildFiles, type CustomBuildFiles } from './custom-build-files'
import {
  customBuildUpdateStatus,
  requestableVersion,
  type CustomBuildSnapshot
} from './custom-build-status'
import { customBuildSwitchScript } from './custom-build-switch'

const STATUS_POLL_MS = 3_000

/**
 * The updater of a custom build. It only reads the newest official version number; "download" asks
 * the configured automation for a build, and "install" switches to the build that made.
 */
export class CustomBuildUpdater extends UpdaterSetup {
  private filesInUse: CustomBuildFiles | null = null
  private runAutomation: UpdaterSetupOptions['runCustomBuildAutomation']
  private officialVersion: string | null = null
  private startFailure: UpdaterCodedMessage | null = null
  private releaseCheckRunning = false
  private releaseCheckUserInitiated = false
  private statusPoll: ReturnType<typeof setInterval> | null = null
  /** Withdraws a requested switch; set from the click until the quit is cancelled. */
  private pendingSwitch: (() => void) | null = null

  override setupAutoUpdater(mainWindow: BrowserWindow | null, opts?: UpdaterSetupOptions): void {
    this.runAutomation = opts?.runCustomBuildAutomation ?? this.runAutomation
    this.publishBuildStatus()
    super.setupAutoUpdater(mainWindow, opts)
    if (!this.statusPoll) {
      this.statusPoll = setInterval(() => this.publishBuildStatus(), STATUS_POLL_MS)
      this.statusPoll.unref?.()
    }
  }

  override checkForUpdatesFromMenu(): void {
    this.checkOfficialRelease(true)
  }

  protected override runBackgroundUpdateCheck(): boolean {
    return this.areBackgroundUpdateChecksEnabled() && this.checkOfficialRelease(false)
  }

  override downloadUpdate(): void {
    const version = requestableVersion(this.snapshot())
    if (!version || this.pendingSwitch) {
      this.publishBuildStatus()
      return
    }
    void this.requestBuild(version)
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
    const { record } = this.snapshot()
    if (!this.getInstallReadiness().ok || !record?.switchCommand) {
      return { accepted: false, reason: 'version-mismatch' }
    }
    this.files().clearSwitchError()
    const script = customBuildSwitchScript({
      dir: this.files().dir,
      switchCommand: record.switchCommand,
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
    this.sendToMainWindow('updater:quitAndInstallAborted')
  }

  private startSwitch(script: string): void {
    try {
      relaunchApp('custom-build-switch', undefined, {
        execPath: '/bin/sh',
        args: ['-c', script, 'orca-build-switch']
      })
    } catch (error) {
      this.files().writeSwitchError(errorMessage(error))
      relaunchAppIfPossible('custom-build-switch')
    }
  }

  private files(): CustomBuildFiles {
    this.filesInUse ??= createCustomBuildFiles(join(app.getPath('userData'), 'custom-build'))
    return this.filesInUse
  }

  private snapshot(): CustomBuildSnapshot {
    const files = this.files()
    return {
      currentVersion: app.getVersion(),
      officialVersion: this.officialVersion,
      record: files.readRecord(),
      startFailure: this.startFailure,
      switchError: files.readSwitchError(),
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

  /** Shows what the files say; returns false when they offer nothing. */
  private publishBuildStatus(): boolean {
    const status = customBuildUpdateStatus(this.snapshot())
    if (status && !(this.releaseCheckRunning && this.releaseCheckUserInitiated)) {
      this.sendStatus(status)
    } else if (!status && this.currentStatus.customBuild) {
      this.sendStatus({ state: 'not-available' })
    }
    return status !== null
  }

  private async requestBuild(version: string): Promise<void> {
    const files = this.files()
    this.startFailure = null
    this.officialVersion = version
    const automationId = files.readAutomationId()
    if (!automationId || !this.runAutomation) {
      files.clearRequest()
      this.failRequest(updaterCodedMessage('customBuildNotConfigured', { path: files.configPath }))
      return
    }
    try {
      files.clearSwitchError()
      files.writeRequest(version)
      // An offer hidden earlier must not hide the build the user asked for.
      this.sendToMainWindow('updater:clearDismissal')
      this.publishBuildStatus()
      const run = await this.runAutomation(automationId)
      if (run.status === 'dispatch_failed' || run.status.startsWith('skipped_')) {
        throw new Error(run.error ?? run.status)
      }
    } catch (error) {
      files.clearRequest()
      this.failRequest(
        updaterCodedMessage('customBuildStartFailed', { reason: errorMessage(error) })
      )
    }
  }

  private failRequest(failure: UpdaterCodedMessage): void {
    this.startFailure = failure
    this.publishBuildStatus()
  }

  private checkOfficialRelease(userInitiated: boolean): boolean {
    if (this.pendingSwitch) {
      return false
    }
    if (userInitiated) {
      this.releaseCheckUserInitiated = true
      this.sendStatus({ state: 'checking', userInitiated: true })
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
      this.recordCompletedUpdateCheck()
    }
    this.scheduleAutomaticUpdateCheck(
      tag ? AUTO_UPDATE_CHECK_INTERVAL_MS : AUTO_UPDATE_RETRY_INTERVAL_MS
    )
    if (this.publishBuildStatus() || (!tag && !userInitiated)) {
      return
    }
    this.sendStatus(
      tag
        ? { state: 'not-available', userInitiated }
        : { state: 'error', ...updaterCodedMessage('updateServerUnreachable'), userInitiated }
    )
  }
}
