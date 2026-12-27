/** Legacy Orca profiles can carry a disabled board flag. MyHarness enables it on load. */
export type WorkspaceBoardRolloutSettings = {
  workspaceBoardAvailable?: boolean
}

export function isWorkspaceBoardAvailable(
  settings: WorkspaceBoardRolloutSettings | null | undefined
): boolean {
  return settings?.workspaceBoardAvailable !== false
}
