import { useTranslate } from '@/i18n/use-translate'

export function SvnDiff({ diff }: { diff: string }) {
  const t = useTranslate()
  const lines = diff.slice(0, 256000).split('\n')
  return (
    <pre className="min-w-fit font-mono leading-5">
      {lines.slice(0, 3000).map((line, i) => (
        <span
          key={i}
          className={
            line.startsWith('+')
              ? 'bg-(--diff-added-background)'
              : line.startsWith('-')
                ? 'bg-(--diff-removed-background)'
                : undefined
          }
        >
          {line}
          {'\n'}
        </span>
      ))}
      {(lines.length > 3000 || diff.length > 256000) && t('svn.truncated', 'Preview truncated')}
    </pre>
  )
}
