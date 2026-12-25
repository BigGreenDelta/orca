import { Loader2, Minus } from 'lucide-react'
import type {
  CustomBuildUpdate,
  UpdateStatus
} from '../../../../../shared/updater/update-status-types'
import { getReleaseNotesUrlForVersion } from '../../../../../shared/updater/release-channel'
import { Button } from '../../ui/button'
import { NoticeCloseButton } from '../../ui/notice-close-button'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

/** The update card of a custom build: offer, progress and restart. Failures use the shared error card. */
export function CustomBuildCardContent({
  status,
  update,
  onBuild,
  onRestart,
  onDismiss,
  onCollapse
}: {
  status: UpdateStatus
  update: CustomBuildUpdate
  onBuild: () => void
  onRestart: () => void
  onDismiss: () => void
  onCollapse: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (status.state === 'available') {
    return (
      <div className="flex flex-col gap-2.5 p-3.5">
        <NoticeCloseButton
          label={t('auto.components.UpdateCard.318d3b4bc7', 'Dismiss update')}
          onClick={onDismiss}
        />
        <h3 className="text-sm font-semibold">
          {t('auto.components.UpdateCard.9abc59f814', 'Update Available')}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t(
            'updates.customBuild.offer',
            'Orca {{version}} is out. Your version can be built on top of it while you keep working.',
            { version: status.version }
          )}
        </p>
        <button
          type="button"
          className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground self-start"
          onClick={(event) =>
            openAppHttpLink(getReleaseNotesUrlForVersion(status.version), { event })
          }
        >
          {t('auto.components.UpdateCard.44324ef542', 'Release notes')}
        </button>
        <Button size="sm" onClick={onBuild} className="mt-0.5 w-full">
          {t('updates.customBuild.build', 'Build our version')}
        </Button>
      </div>
    )
  }
  if (status.state !== 'downloading' && status.state !== 'downloaded') {
    return null
  }
  const building = status.state === 'downloading'
  return (
    <div className="flex flex-col gap-3 p-4" aria-busy={building}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          {building && (
            <Loader2 className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none" />
          )}
          {building
            ? t('updates.customBuild.buildingTitle', 'Preparing your build')
            : t('updates.customBuild.readyTitle', 'Your build is ready')}
        </h3>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 min-w-[44px] min-h-[44px] -m-2"
          onClick={onCollapse}
          aria-label={t('auto.components.UpdateCard.8acbdd3961', 'Minimize to status bar')}
        >
          <Minus className="size-3.5" />
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {building
          ? t(
              'updates.customBuild.buildingSummary',
              'Orca {{version}} is being merged, built and tested. You can keep working.',
              { version: status.version }
            )
          : t(
              'updates.customBuild.readySummary',
              '{{label}} is built and tested. Restarting backs up your profile first, so Orca stays closed for about a minute.',
              { label: update.label ?? status.version }
            )}
      </p>
      {building && update.message ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{update.message}</p>
      ) : null}
      {building ? null : (
        <Button size="sm" onClick={onRestart} className="w-full">
          {t('updates.customBuild.restart', 'Restart to update')}
        </Button>
      )}
    </div>
  )
}
