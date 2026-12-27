import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectTrigger,
  SelectItem,
  SelectContent,
  SelectValue
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate, useIntlLocale, type Translate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { GiteaTimeline } from '../../../../../shared/source-control/gitea-board'
import { stages, type Card, type Mark } from './board-model'

export function stageNames(t: Translate) {
  return {
    pending: t('myHarness.board.pending', 'Pending'),
    replied: t('myHarness.board.replied', 'Replied'),
    retesting: t('myHarness.board.retesting', 'Retesting'),
    done: t('myHarness.board.done', 'Done')
  }
}

export function IssueDetail({
  card,
  timeline,
  onClose,
  onSave,
  retry
}: {
  card: Card
  timeline?: GiteaTimeline | null
  onClose: () => void
  onSave: (mark: Mark) => void
  retry: () => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [mark, setMark] = useState(card.mark)
  const { issue } = card
  const names = stageNames(t)
  const stageLabel = t('myHarness.board.stage', 'Board stage')
  const date = (at: number) => new Date(at).toLocaleString(locale)
  const eventLabels: Record<string, string> = {
    comment: t('myHarness.board.comment', 'Comment'),
    label: t('myHarness.board.label', 'Label'),
    assignees: t('myHarness.board.assignees', 'Assignees'),
    close: t('myHarness.board.closed', 'Closed'),
    reopen: t('myHarness.board.reopen', 'Reopened')
  }
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <SheetContent className="w-full">
        <SheetHeader className="border-b pr-12">
          <SheetDescription className="wrap-anywhere">
            {issue.id} · {issue.state === 'open' ? t('myHarness.open', 'Open') : eventLabels.close}
          </SheetDescription>
          <SheetTitle className="wrap-anywhere">{issue.title}</SheetTitle>
        </SheetHeader>
        <div className="scrollbar-sleek flex min-h-0 flex-col gap-5 overflow-y-auto p-5 text-sm wrap-anywhere">
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {issue.author} · {date(issue.created)}
              </span>
              <Button
                size="xs"
                variant="outline"
                onClick={(event) => openAppHttpLink(issue.url, { event })}
              >
                <ExternalLink />
                {t('myHarness.board.link', 'Open in Gitea')}
              </Button>
            </div>
            <p>
              {eventLabels.assignees} · {issue.assignees.join(', ') || '—'}
            </p>
            {issue.labels.length > 0 && (
              <p>
                {eventLabels.label} · {issue.labels.join(' · ')}
              </p>
            )}
            {card.deadline && (
              <p>
                {issue.due
                  ? t('myHarness.board.due', 'Due')
                  : t('myHarness.board.estimated', 'SLA deadline')}{' '}
                · {date(card.deadline)}
              </p>
            )}
            {issue.body && <p className="pt-2 whitespace-pre-wrap select-text">{issue.body}</p>}
          </section>
          <form
            className="space-y-3 border-y py-4"
            onSubmit={(event) => {
              event.preventDefault()
              onSave(mark)
            }}
          >
            <h3 className="font-semibold">{t('myHarness.board.local', 'Local annotations')}</h3>
            <div className="flex flex-wrap items-center gap-3">
              <span>{stageLabel}</span>
              <Select
                value={mark.stage ?? 'auto'}
                onValueChange={(value) =>
                  setMark({ ...mark, stage: stages.find((stage) => stage === value) })
                }
              >
                <SelectTrigger aria-label={stageLabel} size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">
                    {t('myHarness.board.auto', 'Automatic')} · {names[card.automatic]}
                  </SelectItem>
                  {stages.map((stage) => (
                    <SelectItem key={stage} value={stage}>
                      {names[stage]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={!!mark.hidden}
                  onCheckedChange={(value) => setMark({ ...mark, hidden: !!value })}
                />
                {t('myHarness.board.ignore', 'Ignore')}
              </label>
            </div>
            <label className="flex items-center gap-2">
              <span className="shrink-0">{t('myHarness.board.duplicate', 'Duplicate of')}</span>
              <Input
                density="compact"
                placeholder="#123"
                value={mark.duplicate ?? ''}
                onChange={(e) => setMark({ ...mark, duplicate: e.target.value })}
              />
            </label>
            <Textarea
              value={mark.note ?? ''}
              aria-label={t('myHarness.board.note', 'Note')}
              placeholder={t('myHarness.board.note', 'Note')}
              onChange={(e) => setMark({ ...mark, note: e.target.value })}
            />
            <Button size="sm" type="submit">
              {t('myHarness.board.save', 'Save')}
            </Button>
          </form>
          <section className="space-y-3">
            <h3 className="font-semibold">
              {t('myHarness.board.timeline', 'Activity')} · {issue.comments}{' '}
              {t('myHarness.board.comments', 'comments')}
            </h3>
            {timeline === undefined ? (
              <DelayedLoadingStatus label={t('myHarness.board.reading', 'Loading activity…')} />
            ) : timeline === null ? (
              <Button size="sm" variant="outline" onClick={retry}>
                {t('myHarness.board.retry', 'Retry loading activity')}
              </Button>
            ) : (
              timeline.events.map((entry, index) => (
                <div key={index} className="space-y-1 border-l pl-3">
                  <p className="text-xs text-muted-foreground">
                    {entry.actor} · {eventLabels[entry.type] ?? entry.type} · {date(entry.at)}
                  </p>
                  {entry.text && <p className="whitespace-pre-wrap select-text">{entry.text}</p>}
                </div>
              ))
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  )
}
