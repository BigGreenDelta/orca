// @protected-copy scope=file
import { translate } from '@/i18n/i18n'
import {
  UPDATER_FAILURE_COPY,
  type UpdaterFailureCode
} from '../../../../shared/updater/updater-failure-copy'
import type { UpdaterMessageParam } from './updater-message-copy'

/** Updater messages that only a custom build sends. */
export const CUSTOM_BUILD_FAILURES = {
  customBuildNotConfigured: (param) => {
    const path = param('path')
    return path === null
      ? null
      : translate(
          'updates.failure.customBuildNotConfigured',
          UPDATER_FAILURE_COPY.customBuildNotConfigured,
          { path }
        )
  },
  customBuildStartFailed: (param) => {
    const reason = param('reason')
    return reason === null
      ? null
      : translate(
          'updates.failure.customBuildStartFailed',
          UPDATER_FAILURE_COPY.customBuildStartFailed,
          { reason }
        )
  },
  customBuildStalled: () =>
    translate('updates.failure.customBuildStalled', UPDATER_FAILURE_COPY.customBuildStalled),
  customBuildNeedsYou: () =>
    translate('updates.failure.customBuildNeedsYou', UPDATER_FAILURE_COPY.customBuildNeedsYou),
  customBuildFailed: () =>
    translate('updates.failure.customBuildFailed', UPDATER_FAILURE_COPY.customBuildFailed),
  customBuildSwitchFailed: (param) => {
    const reason = param('reason')
    return reason === null
      ? null
      : translate(
          'updates.failure.customBuildSwitchFailed',
          UPDATER_FAILURE_COPY.customBuildSwitchFailed,
          { reason }
        )
  }
} satisfies Partial<Record<UpdaterFailureCode, (param: UpdaterMessageParam) => string | null>>
