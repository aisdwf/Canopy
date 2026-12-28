import type { Translate } from '@/i18n/use-translate'
import type { ThinkingMode } from '../../../../../shared/harness'

export function thinkingChoices(t: Translate): { value: ThinkingMode; label: string }[] {
  return [
    { value: 'default', label: t('myHarness.thinkingDefault', 'Server default') },
    { value: 'think', label: t('myHarness.think', 'Think') },
    { value: 'nothink', label: t('myHarness.noThink', 'No thinking') }
  ]
}
