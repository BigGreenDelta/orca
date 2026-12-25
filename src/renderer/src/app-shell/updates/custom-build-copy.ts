import type { Translate } from '@/i18n/use-translate'
import type { CustomBuildUpdate } from '../../../../shared/updater/update-status-types'

/** Short name of a custom build problem, shared by the card, the pill, Settings and the status bar. */
export function customBuildProblemTitle(
  phase: CustomBuildUpdate['phase'] | undefined,
  t: Translate
): string {
  switch (phase) {
    case 'needs-you':
      return t('updates.customBuild.needsYouTitle', 'Build needs you')
    case 'ready':
    case 'switch-failed':
      return t('updates.customBuild.switchFailedTitle', 'Could not switch builds')
    case 'failed':
    case 'offer':
    case 'building':
    case undefined:
      return t('updates.customBuild.failedTitle', 'Build failed')
  }
}

export function customBuildBuildingLabel(t: Translate): string {
  return t('updates.customBuild.building', 'Building…')
}
