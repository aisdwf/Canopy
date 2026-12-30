import { registerLazyIpcHandleGroup } from './lazy-ipc-handle-group'

export function registerHarness(): void {
  registerLazyIpcHandleGroup(
    [
      'harness:load',
      'harness:listModels',
      'harness:save',
      'harness:runTurn',
      'harness:toolResult',
      'harness:renameSession',
      'harness:complete',
      'harness:shell',
      'harness:cancel',
      'harness:listSessions',
      'harness:loadSession',
      'harness:beginRewind',
      'harness:finishRewind',
      'harness:deleteSession'
    ],
    async (ipc) => {
      const { registerHarnessHandlers } = await import('../harness/ipc')
      registerHarnessHandlers(ipc)
    }
  )
}
