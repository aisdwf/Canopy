import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { doneRanges, type Preferences } from './board-model'

export function CompletionFilter({
  prefs,
  update
}: {
  prefs: Preferences
  update: (next: Preferences) => void
}) {
  const t = useTranslate()
  return (
    <div className="ml-auto flex items-center gap-1.5">
      <label className="flex items-center gap-1.5">
        <Checkbox
          checked={prefs.showDone}
          onCheckedChange={(value) => update({ ...prefs, showDone: value === true })}
        />
        {t('myHarness.board.showDone', 'Show completed')}
      </label>
      {prefs.showDone && (
        <Select
          value={String(prefs.doneDays)}
          onValueChange={(value) => {
            const doneDays = doneRanges.find((days) => String(days) === value)
            if (doneDays !== undefined) {
              update({ ...prefs, doneDays })
            }
          }}
        >
          <SelectTrigger
            size="sm"
            density="compact"
            aria-label={t('myHarness.board.doneRange', 'Completion period')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {doneRanges.map((days) => (
              <SelectItem key={days} value={String(days)}>
                {days === 0
                  ? t('myHarness.board.allTime', 'All time')
                  : t('myHarness.board.lastDays', 'Last {{days}} days', { days })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}
