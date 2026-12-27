import type { GlobalSettings } from './global-settings-types'

// Older Orca profiles and partial settings writes can still contain retired switches.
export const MYHARNESS_SETTINGS = {
  workspaceBoardAvailable: true,
  experimentalPet: false,
  experimentalAgentDashboardPopout: false,
  experimentalAgentHibernation: false,
  experimentalEphemeralVms: false,
  experimentalBunAotRuntime: false,
  experimentalBunAotRuntimeOptOut: true,
  experimentalMacTerminalHostIdentity: false,
  experimentalSlackQuestionCards: false,
  experimentalSharedCodexServers: false,
  artifactsEnabled: false,
  artifactSharingEnabled: false,
  agentSkillSharingEnabled: false,
  showArtifactsButton: false,
  showMobileButton: false,
  experimentalMobile: false,
  mobileEmulatorEnabled: false,
  floatingTerminalEnabled: false,
  antigravityServerAutoUpdateEnabled: false,
  claudeOAuthUsageEnabled: false,
  pluginUpdatePolicy: 'manual',
  pluginFileTypeSuggestions: false,
  defaultTuiAgent: 'blank'
} satisfies Partial<GlobalSettings>

export function restrictMyHarnessUpdates(updates: Partial<GlobalSettings>): void {
  for (const [key, value] of Object.entries(MYHARNESS_SETTINGS)) {
    if (Object.hasOwn(updates, key)) {
      Object.assign(updates, { [key]: value })
    }
  }
  if (updates.voice) {
    updates.voice = { ...updates.voice, enabled: false }
  }
}
