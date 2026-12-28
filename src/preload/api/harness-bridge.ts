import { ipcRenderer } from 'electron'
import type { HarnessApi } from '../../shared/harness'
import { subscribeToIpc } from './subscribe-to-ipc'

export const harnessApi: HarnessApi = {
  load: () => ipcRenderer.invoke('harness:load'),
  listModels: (input) => ipcRenderer.invoke('harness:listModels', input),
  save: (input) => ipcRenderer.invoke('harness:save', input),
  complete: (request) => ipcRenderer.invoke('harness:complete', request),
  shell: (request) => ipcRenderer.invoke('harness:shell', request),
  cancel: (id) => ipcRenderer.invoke('harness:cancel', id),
  onText: (listener) =>
    subscribeToIpc('harness:text', (_, id, text, phase) => listener(id, text, phase)),
  listSessions: (scopePaths) => ipcRenderer.invoke('harness:listSessions', scopePaths),
  loadSession: (sessionId) => ipcRenderer.invoke('harness:loadSession', sessionId),
  saveSession: (input) => ipcRenderer.invoke('harness:saveSession', input),
  renameSession: (sessionId, title, source) =>
    ipcRenderer.invoke('harness:renameSession', sessionId, title, source),
  deleteSession: (sessionId) => ipcRenderer.invoke('harness:deleteSession', sessionId)
}
