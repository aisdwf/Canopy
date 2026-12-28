import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { GiteaIssue } from '../../../../../shared/source-control/gitea-board'
import type { IssueAction } from '../../../../../shared/source-control/gitea-workflow'

export function IssueLabelMenu({
  scope,
  issue,
  busy,
  submit
}: {
  scope: string
  issue: GiteaIssue
  busy: boolean
  submit: (change: Pick<IssueAction, 'addLabels' | 'removeLabel'>) => Promise<void>
}) {
  const t = useTranslate()
  const [choices, setChoices] = useState<string[] | null>()
  function load(open: boolean) {
    if (open && !choices) {
      setChoices(undefined)
      void window.api.giteaBoard
        .labels(scope, issue.id)
        .then(setChoices)
        .catch(() => setChoices(null))
    }
  }
  return (
    <DropdownMenu onOpenChange={load}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="xs" disabled={busy}>
          {t('auto.components.GitHubItemDialog.4ba0132f37', 'Edit labels')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="scrollbar-sleek max-h-72 w-64 overflow-y-auto">
        {choices === undefined ? (
          <DelayedLoadingStatus
            className="p-2"
            label={t('myHarness.board.loadingLabels', 'Loading labels…')}
          />
        ) : choices === null ? (
          <p role="alert" className="p-2 text-xs text-destructive">
            {t('myHarness.board.labelError', 'Could not load repository labels.')}
          </p>
        ) : !choices.length && !issue.labels.length ? (
          <p className="p-2 text-xs text-muted-foreground">
            {t('myHarness.board.noLabels', 'No repository labels')}
          </p>
        ) : (
          [...new Set([...issue.labels, ...choices])].map((name) => (
            <DropdownMenuCheckboxItem
              key={name}
              className="wrap-anywhere"
              checked={issue.labels.includes(name)}
              onCheckedChange={(checked) =>
                void submit(checked ? { addLabels: [name] } : { removeLabel: name })
              }
            >
              {name}
            </DropdownMenuCheckboxItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
