import { app } from 'electron'
import { isCustomBuild } from '#shared/app-lifecycle/identity/custom-build-flag'

/** False when this copy must never replace itself: a development run, or a custom build whose
 * official releases would overwrite it (built with ORCA_SELF_UPDATE_DISABLED=1). */
export function canSelfUpdate(): boolean {
  return app.isPackaged && !isCustomBuild()
}
