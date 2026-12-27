// An Orca terminal exports session routing, hook endpoints and access tokens to child apps.
export function clearInheritedOrcaEnvironment(env: NodeJS.ProcessEnv): void {
  if (
    !env.ORCA_USER_DATA_PATH &&
    !env.ORCA_USER_DATA &&
    !env.ORCA_CLI_COMMAND &&
    !env.ORCA_CLI_BIN_DIR
  ) {
    return
  }
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('ORCA_') &&
      key !== 'ORCA_BACKGROUND_LAUNCH' &&
      !key.startsWith('ORCA_E2E_')
    ) {
      delete env[key]
    }
  }
}
