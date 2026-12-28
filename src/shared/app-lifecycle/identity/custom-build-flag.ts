declare const ORCA_SELF_UPDATE_DISABLED: boolean

/** True for a build made with ORCA_SELF_UPDATE_DISABLED=1: official releases must never replace it. */
export function isCustomBuild(): boolean {
  // Undefined where a bundle does not substitute the constant, such as unit tests.
  return typeof ORCA_SELF_UPDATE_DISABLED !== 'undefined' && ORCA_SELF_UPDATE_DISABLED
}
