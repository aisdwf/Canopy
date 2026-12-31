import { workflowDraft, repoKey, type WorkflowDraft } from '@/lib/workspace/task-workflow'
import { useTaskName } from './TaskNameField'
import { TaskWorkflowFields } from '@/components/sidebar/TaskWorkflowFields'
import { hasComposerModalUnsavedDraft, type ComposerModalData } from './composer-modal-data'
import { reopenedBaseBranch } from './reopened-base-branch'
import { toast } from 'sonner'
import {
  formatWorkspaceCreateError,
  getWorkspaceCreateErrorToastMessage
} from '@/lib/workspace/creation/workspace-create-error-format'
import React, { Suspense, useCallback, useEffect, useRef } from 'react'
import {
  useManageHostsSettingsAction,
  useManageProjectsSettingsAction
} from '@/components/new-workspace/type-ahead/manage-settings-navigation'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { DirectWorkItemSetupDialog, HostedAddRepoDialog } from './composer-lazy-dialogs'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NewWorkspaceComposerDialog } from './NewWorkspaceComposerDialog'
import NewWorkspaceComposerCard from '@/components/new-workspace/composer/NewWorkspaceComposerCard'
import { useComposerHostedAddProject } from '../project-selection/use-composer-hosted-add-project'
import { useComposerState } from '@/hooks/useComposerState'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { searchRuntimeRepoBaseRefs } from '@/runtime/source-control/references/runtime-repo-client'
import { shouldAllowComposerEnterSubmitTarget } from '@/lib/workspace/creation/new-workspace-enter-guard'
import { isScreenSubmitShortcut } from '@/lib/keyboard/screen-submit-shortcut'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import '@/components/sidebar/workspace-creation/folder/folder-workspace-source-repos'
import { getFolderWorkspacePrimaryActionLabel } from '@/components/sidebar/workspace-creation/folder/folder-workspace-source-selection'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { appStoreActions } from '@/store/actions'

export default function NewWorkspaceComposerModal({
  opener
}: {
  opener?: HTMLElement | null
}): React.JSX.Element | null {
  const visible = useAppStoreKey('activeModal', (s) => s === 'new-workspace-composer')
  const modalData: ComposerModalData | undefined = useAppStoreKey('modalData')

  if (!visible) {
    return null
  }
  if (modalData?.directSetup) {
    return (
      <Suspense fallback={null}>
        <DirectWorkItemSetupDialog key={modalData.directSetup.id} request={modalData.directSetup} />
      </Suspense>
    )
  }

  return (
    <ComposerModalBody
      modalData={modalData ?? {}}
      opener={opener}
      onClose={appStoreActions.closeModal}
    />
  )
}

function ComposerModalBody({
  modalData,
  opener,
  onClose
}: {
  modalData: ComposerModalData
  opener: HTMLElement | null | undefined
  onClose: () => void
}): React.JSX.Element {
  const submitCancelledRef = useRef(false)
  const handleDismiss = useCallback(() => {
    submitCancelledRef.current = true
    onClose()
  }, [onClose])
  const isSubmissionCancelled = useCallback(() => submitCancelledRef.current, [])

  return (
    <NewWorkspaceComposerDialog
      opener={opener}
      onDismiss={handleDismiss}
      wasDismissed={isSubmissionCancelled}
    >
      <QuickTabBody
        modalData={modalData}
        onClose={onClose}
        isSubmissionCancelled={isSubmissionCancelled}
      />
    </NewWorkspaceComposerDialog>
  )
}

function QuickTabBody({
  modalData,
  onClose,
  isSubmissionCancelled
}: {
  modalData: ComposerModalData
  onClose: () => void
  isSubmissionCancelled: () => boolean
}): React.JSX.Element {
  const t = useTranslate()
  const {
    cardProps,
    composerRef,
    onComposerNodeChange,
    nameInputRef,
    submitQuick,
    createDisabled: composerDisabled,
    parentBranchPrefill,
    selectAddedProjectRepo,
    selectAddedProjectGroup
  } = useComposerState({
    initialName: modalData.prefilledName ?? '',
    // Quick create ignores legacy prompt-prefill payloads.
    initialPrompt: '',
    initialNote: modalData.recovery?.note,
    initialLinkedWorkItem: modalData.linkedWorkItem ?? null,
    initialGitHubWorkItem: modalData.initialGitHubWorkItem ?? null,
    initialTaskSourceContext: modalData.taskSourceContext ?? null,
    initialWorkspaceTarget: modalData.initialWorkspaceTarget ?? null,
    initialRepoId: modalData.initialRepoId,
    initialEphemeralVmRecipeId: modalData.initialEphemeralVmRecipeId,
    initialProjectGroupId: modalData.initialProjectGroupId,
    initialWorkspaceStatus: modalData.initialWorkspaceStatus,
    initialParentWorktreeId: modalData.initialParentWorktreeId,
    ...(modalData.initialBaseBranch ? { initialBaseBranch: modalData.initialBaseBranch } : {}),
    initialBaseBranchStartPoint: modalData.initialBaseBranchStartPoint,
    persistDraft: false,
    onCreated: onClose,
    isSubmissionCancelled,
    ...(modalData.telemetrySource ? { telemetrySource: modalData.telemetrySource } : {}),
    enableIssueAutomation: modalData.enableIssueAutomation === true
  })
  const isFolderWorkspaceTarget =
    cardProps.projectOptions.find((option) => option.id === cardProps.selectedProjectId)?.kind ===
    'project-group'
  const [draft, setDraft] = React.useState<WorkflowDraft | undefined>(modalData.workflow)
  const owner = React.useMemo(
    () =>
      ({
        repoId: cardProps.repoId,
        hostId: cardProps.selectedRepoExecutionHostId ?? 'local'
      }) as const,
    [cardProps.repoId, cardProps.selectedRepoExecutionHostId]
  )
  const key = repoKey(owner)
  const workflow =
    draft?.key === key
      ? draft
      : workflowDraft(
          owner,
          draft?.issues ?? (modalData.initialGiteaIssue ? [modalData.initialGiteaIssue] : [])
        )
  const manualWorktree = cardProps.selectedRepoIsGit && !isFolderWorkspaceTarget
  const needsRepo = !manualWorktree && workflow.issues.length > 0
  const { taskName, field, source, setSourceUrl, resetName } = useTaskName({
    enabled:
      manualWorktree && !cardProps.smartNameSelection && !cardProps.selectedEphemeralVmRecipeId,
    name: cardProps.name,
    onChange: cardProps.onNameValueChange,
    disabled: cardProps.creating || cardProps.selectedRepoRequiresConnection,
    initialName: modalData.prefilledName,
    initialSource: modalData.initialGiteaIssue?.url,
    issues: workflow.issues
  })
  const [baseResolvedFor, setBaseResolvedFor] = React.useState<string>()
  if (baseResolvedFor && (baseResolvedFor !== key || !manualWorktree)) {
    setBaseResolvedFor(undefined)
  }
  const preferMain =
    manualWorktree &&
    !!owner.repoId &&
    baseResolvedFor !== key &&
    !cardProps.baseBranch &&
    !cardProps.smartNameSelection &&
    !cardProps.selectedRepo?.worktreeBaseRef &&
    !cardProps.selectedRepoRequiresConnection &&
    !cardProps.creating
  const createDisabled =
    composerDisabled ||
    (field && !taskName) ||
    needsRepo ||
    preferMain ||
    (!isFolderWorkspaceTarget && !!workflow.pending)
  const onBaseBranchChange = useLatestHandler(cardProps.onBaseBranchChange)
  useEffect(() => {
    if (!preferMain) {
      return
    }
    let active = true
    void searchRuntimeRepoBaseRefs(owner.hostId, owner.repoId, 'origin/main', 30)
      .catch(() => [])
      .then((refs) => {
        if (!active) {
          return
        }
        setBaseResolvedFor(key)
        const main = refs.find((ref) => ref === 'refs/remotes/origin/main' || ref === 'origin/main')
        if (main) {
          onBaseBranchChange(main)
        }
      })
    return () => {
      active = false
    }
  }, [preferMain, key, owner.hostId, owner.repoId, onBaseBranchChange])
  const handleCreate = useCallback(async (): Promise<void> => {
    if (createDisabled) {
      return
    }
    await submitQuick(null, {
      taskName,
      namingSource: source?.url,
      workflow: manualWorktree && workflow.issues.length ? workflow : undefined,
      onResetForNextCreate: () => {
        setDraft(workflowDraft(owner))
        resetName()
      },
      setupOnly: true,
      onLegacyPreparationFailure: (error) => {
        if (isSubmissionCancelled()) {
          return
        }
        const snapshot = {
          ...modalData,
          initialGiteaIssue: source,
          prefilledName: taskName ?? cardProps.name,
          initialRepoId: cardProps.repoId,
          ...reopenedBaseBranch(parentBranchPrefill, cardProps),
          initialWorkspaceTarget:
            cardProps.selectedProjectId && cardProps.selectedRepoExecutionHostId
              ? {
                  projectId: cardProps.selectedProjectId,
                  hostId: cardProps.selectedRepoExecutionHostId,
                  projectHostSetupId: cardProps.selectedProjectHostSetupId ?? null
                }
              : modalData.initialWorkspaceTarget,
          linkedWorkItem: cardProps.linkedWorkItem,
          workflow,
          recovery: { agent: null, note: cardProps.note }
        }
        toast.error(getWorkspaceCreateErrorToastMessage(formatWorkspaceCreateError(error)), {
          action: {
            label: translate('auto.lib.composerCreateHandoff.reopen', 'Reopen'),
            onClick: () => {
              if (!isSubmissionCancelled() && useAppStore.getState().activeModal === 'none') {
                useAppStore.getState().openModal('new-workspace-composer', snapshot)
              }
            }
          }
        })
      }
    })
  }, [
    createDisabled,
    taskName,
    source,
    resetName,
    owner,
    manualWorktree,
    workflow,
    submitQuick,
    isSubmissionCancelled,
    modalData,
    cardProps,
    parentBranchPrefill
  ])
  const addProject = useComposerHostedAddProject({
    nameInputRef,
    selectAddedProjectRepo,
    selectAddedProjectGroup
  })
  const primaryActionLabel = isFolderWorkspaceTarget
    ? getFolderWorkspacePrimaryActionLabel(t)
    : cardProps.selectedRepoIsGit
      ? t('auto.components.NewWorkspaceComposerModal.createWorktree', 'Create worktree')
      : t('auto.components.NewWorkspaceComposerModal.createWorkspace', 'Create workspace')

  // Let Radix own Escape for the topmost layer. This dialog auto-focuses input, so page-style blur-first handling swallowed its first Escape.
  const nestedDialogOpen = addProject.addProjectOpen || addProject.nestedDialogCount > 0
  useEffect(() => {
    if (nestedDialogOpen) {
      // Nested dialogs own input; never submit the underlying composer through this capture handler.
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      // Creation uses the screen submit chord, outside configurable app commands.
      if (
        !isScreenSubmitShortcut(event) ||
        !(event.target instanceof HTMLElement) ||
        !shouldAllowComposerEnterSubmitTarget(event.target, composerRef.current) ||
        createDisabled ||
        composerRef.current?.hasAttribute('data-sparse-preset-editing')
      ) {
        return
      }
      event.preventDefault()
      void handleCreate()
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [composerRef, createDisabled, handleCreate, nestedDialogOpen])

  const hasUnsavedDraft = draft === workflow || hasComposerModalUnsavedDraft(cardProps, modalData)
  const handleManageProjects = useManageProjectsSettingsAction(hasUnsavedDraft)
  const handleManageHosts = useManageHostsSettingsAction(hasUnsavedDraft)
  return (
    <>
      <DialogHeader className="gap-1">
        <DialogTitle className="text-base font-semibold">
          {isFolderWorkspaceTarget
            ? t(
                'auto.components.sidebar.FolderWorkspaceComposerDialog.title',
                'Create Folder Workspace'
              )
            : primaryActionLabel}
        </DialogTitle>
        <DialogDescription className={needsRepo ? undefined : 'sr-only'}>
          {needsRepo
            ? t('myHarness.board.pickRepo', 'Select a repository to link this Gitea issue.')
            : t('myHarness.create', 'Choose a project and workspace name.')}
        </DialogDescription>
      </DialogHeader>
      <NewWorkspaceComposerCard
        contextualTourSource={modalData.contextualTourSource}
        // Keep focus rings inside the scroll padding while aligning content edges to the dialog's 24px inset.
        contentClassName="-mx-2 flex-1 overflow-y-auto px-2 pb-1 scrollbar-sleek"
        composerRef={composerRef}
        onComposerNodeChange={onComposerNodeChange}
        nameInputRef={nameInputRef}
        {...cardProps}
        onBaseBranchChange={(branch) => {
          setBaseResolvedFor(key)
          cardProps.onBaseBranchChange(branch)
        }}
        taskNameField={field}
        workflowFields={
          manualWorktree &&
          cardProps.repoId && (
            <TaskWorkflowFields
              key={key}
              creation
              namingSource={field?.issue?.url}
              onNamingSourceChange={setSourceUrl}
              disabled={cardProps.creating}
              draft={workflow}
              onChange={setDraft}
              git={cardProps.selectedRepoIsGit}
            />
          )
        }
        projectLocked={modalData.lockProject === true}
        createDisabled={createDisabled}
        primaryActionLabel={primaryActionLabel}
        onCreate={() => void handleCreate()}
        onAddProjectOverride={addProject.handleOpenAddProject}
        onAddProjectEntryRequest={addProject.handleOpenAddProjectEntryRequest}
        onNestedDialogOpenChange={addProject.handleNestedDialogOpenChange}
        onManageProjects={handleManageProjects}
        onManageHosts={handleManageHosts}
      />
      {addProject.addProjectMounted ? (
        <Suspense fallback={null}>
          <HostedAddRepoDialog hosted={addProject.addProjectController} />
        </Suspense>
      ) : null}
    </>
  )
}
