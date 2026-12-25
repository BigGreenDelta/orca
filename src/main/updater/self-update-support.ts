import { app } from 'electron'

/** False when this copy must never replace itself: a development run, or a custom build whose
 * official releases would overwrite it (built with ORCA_SELF_UPDATE_DISABLED=1). */
export function canSelfUpdate(): boolean {
  // Undefined where the desktop build's constants are not substituted, such as unit tests.
  const disabled = typeof ORCA_SELF_UPDATE_DISABLED !== 'undefined' && ORCA_SELF_UPDATE_DISABLED
  return app.isPackaged && !disabled
}
