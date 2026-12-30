import { Badge } from '@/components/ui/badge'
import { accentInkHex } from '../../../../../shared/color/accent-ink'
import { hexToRgb } from '../../../../../shared/color/rgba-contrast'
import { getGitHubLabelColor } from '../../../../../shared/github/work-items/label-colors'
import type { GiteaIssue } from '../../../../../shared/source-control/gitea-board'

export function IssueLabels({ issue }: { issue: Pick<GiteaIssue, 'labels' | 'labelColors'> }) {
  if (!issue.labels.length) {
    return null
  }
  return (
    <span className="flex max-w-full flex-wrap gap-1">
      {issue.labels.map((name) => {
        const color = getGitHubLabelColor(issue.labelColors, name)
        return (
          <Badge
            key={name}
            variant="compactOutline"
            className="max-w-full whitespace-normal wrap-anywhere"
            style={
              color
                ? { backgroundColor: `#${color}`, color: accentInkHex(hexToRgb(color)) }
                : undefined
            }
          >
            {name}
          </Badge>
        )
      })}
    </span>
  )
}
