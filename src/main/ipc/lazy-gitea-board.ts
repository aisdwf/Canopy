import { registerLazyIpcHandleGroup } from './lazy-ipc-handle-group'

export function registerLazyGiteaBoardHandlers(): void {
  registerLazyIpcHandleGroup(
    [
      'giteaBoard:issue',
      'giteaBoard:preview',
      'giteaBoard:previewTimeline',
      'giteaBoard:labels',
      'giteaBoard:status',
      'giteaBoard:connect',
      'giteaBoard:disconnect',
      'giteaBoard:load',
      'giteaBoard:repos',
      'giteaBoard:timeline'
    ],
    async (ipc) => {
      const { registerGiteaBoard } = await import('./gitea-board')
      registerGiteaBoard(ipc)
    }
  )
}
