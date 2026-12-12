/** The person's approvals for handing custom app scheme links (steam://...) off to the desktop. */
export type AppSchemeHandoffSettings = {
  /** Custom app schemes (lowercased with their colon, e.g. `steam:`) the person confirmed once
   *  through the handoff dialog with "remember my choice" ticked. Later clicks hand off without
   *  asking. Main-only: the dialog is shown from the main process, so renderers never write it. */
  appSchemeHandoffGrants?: string[]
}
