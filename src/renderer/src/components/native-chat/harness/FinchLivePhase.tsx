import { useNow } from '@/lib/window-activity/use-now'
import { useFinchLabels } from '../usage/finch-labels'
import { duration } from '../usage/finch-metrics'
import type { LivePhase } from './harness-store'

export function FinchLivePhase({ live }: { live: LivePhase }) {
  const labels = useFinchLabels()
  const now = useNow(500) - performance.timeOrigin
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="size-2 rounded-full bg-status-success" />
      <span role="status">
        {labels[live.phase]} {live.tool}
      </span>{' '}
      · {duration(Math.max(0, now - live.startedAt))}
    </div>
  )
}
