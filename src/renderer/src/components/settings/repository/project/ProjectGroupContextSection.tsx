import { runWithFinally } from '@/lib/run-with-finally'
import { useId, useState } from 'react'
import { Folder, GitBranch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { projectGroupMembers } from '../../../../../../shared/project/groups/project-group-members'
import type { ProjectGroup } from '../../../../../../shared/project/groups/project-group-types'
import { SettingsGroup } from '../../section-layout/SettingsGroup'

export function ProjectGroupContextSection({ group }: { group: ProjectGroup }): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const groups = useAppStoreKey('projectGroups')
  const repos = useAppStoreKey('repos')
  const members = projectGroupMembers(group, groups, repos)
  const [draft, setDraft] = useState<Pick<ProjectGroup, 'description' | 'instructions'>>({})
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const description = draft.description ?? group.description ?? ''
  const instructions = draft.instructions ?? group.instructions ?? ''
  const changed =
    description.trim() !== (group.description ?? '') ||
    instructions.trim() !== (group.instructions ?? '')
  async function save() {
    setSaving(true)
    setFailed(false)
    await runWithFinally(
      async () => {
        try {
          const saved = await appStoreActions.updateProjectGroup(group.id, draft, {
            hostId: getRepoExecutionHostId(group)
          })
          if (saved) {
            setDraft({})
          } else {
            setFailed(true)
          }
        } catch {
          setFailed(true)
        }
      },
      () => {
        setSaving(false)
      }
    )
  }
  return (
    <>
      <SettingsGroup title={t('myHarness.groupMembers', 'Projects in this group')}>
        {members.length === 0 && (
          <p className="py-3 text-settings-detail text-muted-foreground">
            {t('myHarness.groupEmpty', 'Move projects into this group from the sidebar.')}
          </p>
        )}
        {members.map((repo) => {
          const Icon = repo.kind === 'folder' ? Folder : GitBranch
          return (
            <div data-settings-row="" key={repo.id} className="flex items-center gap-3 py-3">
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate text-sm font-medium">{repo.displayName}</span>
              <span
                className="ms-auto truncate font-mono text-xs text-muted-foreground"
                title={repo.path}
              >
                {repo.path}
              </span>
            </div>
          )
        })}
      </SettingsGroup>
      <SettingsGroup
        title="Finch"
        description={t(
          'myHarness.groupRules',
          'Finch can read sibling repositories. Changes require an attached child worktree. Complex tasks can run in separate sessions.'
        )}
      >
        <div data-settings-row="" className="space-y-2 py-3">
          <Label htmlFor={id}>{t('myHarness.groupDescription', 'Project overview')}</Label>
          <Textarea
            id={id}
            disabled={saving}
            value={description}
            maxLength={1000}
            rows={3}
            placeholder={t(
              'myHarness.groupDescriptionHint',
              'Describe the system and the role of each repository.'
            )}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
          />
        </div>
        <div data-settings-row="" className="space-y-2 py-3">
          <Label htmlFor={`${id}-rules`}>
            {t('myHarness.groupInstructions', 'Finch collaboration instructions')}
          </Label>
          <p className="text-settings-detail text-muted-foreground">
            {t(
              'myHarness.groupInstructionsHint',
              'Add conventions for projects in this group and its subgroups. Keep repository rules in AGENTS.md.'
            )}
          </p>
          <Textarea
            id={`${id}-rules`}
            disabled={saving}
            value={instructions}
            maxLength={4000}
            rows={4}
            onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
          />
          {failed && (
            <p role="alert" className="text-settings-detail text-destructive">
              {t(
                'myHarness.groupError',
                'Could not save group settings. Check the host connection and version.'
              )}
            </p>
          )}
          <div className="flex justify-end">
            <Button size="sm" onClick={save} disabled={!changed || saving}>
              {t('myHarness.saveGroup', 'Save changes')}
            </Button>
          </div>
        </div>
      </SettingsGroup>
    </>
  )
}
