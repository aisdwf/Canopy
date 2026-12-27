export const APP_NAME = 'Canopy'
export const APP_ID = 'dev.canopy.desktop'
export const AGENT_NAME = 'Finch'

export type AppIdentity = {
  name: string
  isDev: boolean
  devLabel: string | null
  devBranch: string | null
  devWorktreeName: string | null
  devRepoRoot: string | null
  dockBadgeLabel: string | null
}
