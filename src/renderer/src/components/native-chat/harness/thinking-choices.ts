import type { Translate } from '@/i18n/use-translate'
import {
  modelThinkingModes,
  type HarnessModel,
  type ThinkingMode
} from '../../../../../shared/harness'

export function thinkingChoices(
  t: Translate,
  model: HarnessModel
): { value: ThinkingMode; label: string }[] {
  return modelThinkingModes(model).map((value) => {
    switch (value) {
      case 'default':
        return { value, label: t('myHarness.thinkingDefault', 'Server default') }
      case 'think':
        return { value, label: t('myHarness.think', 'Think') }
      case 'nothink':
        return { value, label: t('myHarness.noThink', 'No thinking') }
      default:
        return { value, label: value.slice(7) }
    }
  })
}
