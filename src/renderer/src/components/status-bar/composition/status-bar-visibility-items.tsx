import { Activity, GitCommitHorizontal, Plug, Server } from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'
import type { FeatureInteractionId } from '../../../../../shared/feature-education/interactions/feature-interaction-catalog'
import type { StatusBarItem } from '../../../../../shared/ui-chrome/ui-chrome-types'
type StatusBarVisibilityItem = {
  id: StatusBarItem
  icon: React.ReactNode
  label: string
  /** Recorded when the item is toggled. */
  feature?: FeatureInteractionId
}

/** The status bar items this machine can show, in menu order. */
export function statusBarVisibilityItems(t: Translate): StatusBarVisibilityItem[] {
  return [
    {
      id: 'ssh',
      icon: <Server className="size-3.5" />,
      label: t('auto.components.status.bar.StatusBar.24ac89df1a', 'Remote Hosts'),
      feature: 'ssh'
    },
    {
      id: 'resource-usage',
      icon: <Activity className="size-3.5" />,
      label: t('auto.components.status.bar.StatusBar.d1e1a7a6bf', 'Resource Manager'),
      feature: 'resource-manager'
    },
    {
      id: 'ports',
      icon: <Plug className="size-3.5" />,
      label: t('auto.components.status.bar.StatusBar.9659e38343', 'Ports'),
      feature: 'ports'
    },
    {
      id: 'git-blame',
      icon: <GitCommitHorizontal className="size-3.5" />,
      label: t('editor.gitBlame.statusBarItem', 'Git Blame')
    }
  ]
}
