import { app } from 'electron'

/** False when this copy must never replace itself: a development run, or a custom build whose
 * official releases would overwrite it (built with ORCA_SELF_UPDATE_DISABLED=1). */
export function canSelfUpdate(): boolean {
  const disabled =
    typeof ORCA_SELF_UPDATE_DISABLED !== 'undefined'
      ? ORCA_SELF_UPDATE_DISABLED
      : (globalThis as { ORCA_SELF_UPDATE_DISABLED?: boolean }).ORCA_SELF_UPDATE_DISABLED === true
  return app.isPackaged && !disabled
}
