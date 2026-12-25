import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import {
  updaterCodedMessage,
  type UpdaterCodedMessage
} from '../../../shared/updater/updater-failure-copy'
import { compareVersions } from '../releases/updater-fallback'
import type { CustomBuildRecord } from './custom-build-files'

const MINUTE_MS = 60_000
/** Without an update for this long, the build is treated as failed so it can be requested again. */
const STALLED_AFTER_MS = { requested: 60 * MINUTE_MS, building: 6 * 60 * MINUTE_MS }

export type CustomBuildSnapshot = {
  currentVersion: string
  /** Newest official release seen by the last check, when newer than this build. */
  officialVersion: string | null
  record: CustomBuildRecord | null
  /** Why the last request never reached the pipeline. */
  startFailure: UpdaterCodedMessage | null
  switchError: string | null
  now: number
}

/** When a silent build starts to count as failed; null for a state that may last. */
export function stallsAt(record: CustomBuildRecord | null): number | null {
  return record?.state === 'requested' || record?.state === 'building'
    ? record.updatedAtMs + STALLED_AFTER_MS[record.state]
    : null
}

function isStalled(record: CustomBuildRecord, now: number): boolean {
  const deadline = stallsAt(record)
  return deadline !== null && now >= deadline
}

/** The record stops counting once this build already contains its release. */
export function pendingCustomBuild(
  snapshot: Pick<CustomBuildSnapshot, 'currentVersion' | 'record'>
): CustomBuildRecord | null {
  const { record, currentVersion } = snapshot
  return record && compareVersions(record.version, currentVersion) > 0 ? record : null
}

function newestVersion(left: string | null, right: string | null): string | null {
  return left && right ? (compareVersions(left, right) >= 0 ? left : right) : (left ?? right)
}

/** A failed build or switch gives way to a newer official release. */
function isSupersededFailure(
  record: CustomBuildRecord,
  { officialVersion, switchError }: CustomBuildSnapshot
): boolean {
  return (
    (record.state === 'failed' || (record.state === 'ready' && switchError !== null)) &&
    officialVersion !== null &&
    compareVersions(officialVersion, record.version) > 0
  )
}

/** The release a click would request now; null while one is under way, ready, or not needed. */
export function requestableVersion(snapshot: CustomBuildSnapshot): string | null {
  const record = pendingCustomBuild(snapshot)
  const active =
    record &&
    ((record.state === 'ready' && !isSupersededFailure(record, snapshot)) ||
      ((record.state === 'requested' || record.state === 'building') &&
        !isStalled(record, snapshot.now)))
  return active ? null : newestVersion(snapshot.officialVersion, record?.version ?? null)
}

/** One updater status for the current files; null when there is nothing to offer. */
export function customBuildUpdateStatus(snapshot: CustomBuildSnapshot): UpdateStatus | null {
  const record = pendingCustomBuild(snapshot)
  const { officialVersion, startFailure, switchError } = snapshot
  const requestFailed = (
    phase: 'failed' | 'needs-you',
    version: string,
    failure: UpdaterCodedMessage
  ): UpdateStatus => ({
    state: 'error',
    ...failure,
    failurePhase: 'download',
    version,
    retryable: true,
    customBuild: { phase }
  })
  const target = newestVersion(officialVersion, record?.version ?? null)
  if (!target) {
    return null
  }
  if (!record && startFailure) {
    return requestFailed('failed', target, startFailure)
  }
  if (!record || isSupersededFailure(record, snapshot)) {
    return {
      state: 'available',
      version: target,
      changelog: null,
      customBuild: { phase: 'offer' }
    }
  }
  const { version, message } = record
  if (isStalled(record, snapshot.now)) {
    return requestFailed('failed', version, updaterCodedMessage('customBuildStalled'))
  }
  switch (record.state) {
    case 'requested':
    case 'building':
      return {
        state: 'downloading',
        percent: 0,
        version,
        customBuild: { phase: 'building', ...(message ? { message } : {}) }
      }
    case 'needs-you':
      return requestFailed(
        'needs-you',
        version,
        message ? { message } : updaterCodedMessage('customBuildNeedsYou')
      )
    case 'failed':
      return requestFailed(
        'failed',
        version,
        message ? { message } : updaterCodedMessage('customBuildFailed')
      )
    case 'ready': {
      const label = record.label ?? version
      return switchError
        ? {
            state: 'error',
            ...updaterCodedMessage('customBuildSwitchFailed', { reason: switchError }),
            failurePhase: 'install',
            version,
            retryable: true,
            retryAction: 'install',
            customBuild: { phase: 'switch-failed', label }
          }
        : { state: 'downloaded', version, customBuild: { phase: 'ready', label } }
    }
  }
}
