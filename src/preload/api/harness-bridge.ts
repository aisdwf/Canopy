import { ipcRenderer } from 'electron'
import type { HarnessApi } from '../../shared/harness'
import { subscribeToIpc } from './subscribe-to-ipc'

export const harnessApi: HarnessApi = {
  load: () => ipcRenderer.invoke('harness:load'),
  listModels: (input) => ipcRenderer.invoke('harness:listModels', input),
  save: (input) => ipcRenderer.invoke('harness:save', input),
  runTurn: (turn) => ipcRenderer.invoke('harness:runTurn', turn),
  onTurn: (listener) => subscribeToIpc('harness:turn', (_, id, event) => listener(id, event)),
  toolResult: (id, sequence, result) =>
    ipcRenderer.invoke('harness:toolResult', id, sequence, result),
  complete: (request) => ipcRenderer.invoke('harness:complete', request),
  shell: (request) => ipcRenderer.invoke('harness:shell', request),
  cancel: (id) => ipcRenderer.invoke('harness:cancel', id),
  onText: (listener) =>
    subscribeToIpc('harness:text', (_, id, text, phase) => listener(id, text, phase)),
  listSessions: (scopePaths) => ipcRenderer.invoke('harness:listSessions', scopePaths),
  loadSession: (sessionId) => ipcRenderer.invoke('harness:loadSession', sessionId),
  beginRewind: (input) => ipcRenderer.invoke('harness:beginRewind', input),
  finishRewind: (token, commit) => ipcRenderer.invoke('harness:finishRewind', token, commit),
  renameSession: (sessionId, title, source, historyRevision) =>
    ipcRenderer.invoke('harness:renameSession', sessionId, title, source, historyRevision),
  deleteSession: (sessionId, historyRevision) =>
    ipcRenderer.invoke('harness:deleteSession', sessionId, historyRevision)
}
