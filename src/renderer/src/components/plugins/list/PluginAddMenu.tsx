import { FolderPlus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import { RAIL_PAGE_HIDE_NARROW } from '@/components/rail-page/RailPageHeader'
export function PluginAddMenu({
  disabled,
  onChoose,
  railPage = false
}: {
  disabled: boolean
  onChoose: (kind: 'local-path') => void
  /** Rail page header sizing; the label hides when the page is narrow. */
  railPage?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('myHarness.addPlugin', 'Add local plugin')
  return (
    <Button
      variant="outline"
      size={railPage ? 'toolbar' : 'sm'}
      disabled={disabled}
      onClick={() => onChoose('local-path')}
      aria-label={label}
    >
      <FolderPlus />
      {railPage ? <span className={RAIL_PAGE_HIDE_NARROW}>{label}</span> : label}
    </Button>
  )
}
