import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'

export const QuickOpen = lazy(() => import('../../components/file-actions/quick-open/QuickOpen'))
export const WorkspaceCleanupDialog = lazy(
  () => import('../../components/workspace-cleanup/WorkspaceCleanupDialog')
)
export const DeleteOldOrcaChatsDialog = lazy(
  () => import('../../components/perf-notices/DeleteOldOrcaChatsDialog')
)
export const StatusBar = lazy(() =>
  import('../../components/status-bar/StatusBar').then((module) => ({ default: module.StatusBar }))
)
export const AddRepoDialog = lazy(
  () => import('../../components/sidebar/project-admission/dialog/AddRepoDialog')
)
export const NonGitFolderDialog = lazy(
  () => import('../../components/sidebar/project-admission/dialog/NonGitFolderDialog')
)
export const AddProjectFromFolderDialog = lazy(
  () => import('../../components/sidebar/project-admission/dialog/AddProjectFromFolderDialog')
)
export const DiagramViewerModal = lazy(
  () => import('../../components/editor/diagrams/DiagramViewerModal')
)
export const ProjectAddedDialog = lazy(
  () => import('../../components/sidebar/project-admission/completion/ProjectAddedDialog')
)
export const NodeDistMirrorDialog = lazy(
  () => import('../../components/ssh-host-recovery/NodeDistMirrorDialog')
)
export const DeleteWorktreeDialog = lazy(
  () => import('../../components/sidebar/workspace-actions/deletion/DeleteWorktreeDialog')
)
export const PreservedBranchBatchReviewModal = lazy(
  () =>
    import('../../components/sidebar/workspace-actions/deletion/PreservedBranchBatchReviewModal')
)
export const SshPassphraseDialog = lazy(() =>
  import('../../components/ssh-authentication/SshPassphraseDialog').then((module) => ({
    default: module.SshPassphraseDialog
  }))
)
export const RemoteServerUpdateDialog = lazy(
  () => import('../../components/settings/runtime-environments/updates/RemoteServerUpdateDialog')
)
export const NativeChatResumeToasts = lazy(() =>
  import('../../components/native-chat-recovery/toast/NativeChatResumeToastHost').then(
    (module) => ({ default: module.NativeChatResumeToasts })
  )
)
export const WorkspaceCleanupSetupDialog = lazy(
  () => import('../../components/settings/workspace-cleanup/WorkspaceCleanupSetupDialog'),
  { reloadKey: 'workspace-cleanup-setup-dialog' }
)
