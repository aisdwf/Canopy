import { Ellipsis, FolderCog } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/tooltip'
import { PluginAddMenu } from './PluginAddMenu'

export function PluginSettingsMenu({
  open,
  onOpenChange,
  onDevelopment,
  railPage = false
}: {
  featureEnabled: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onDevelopment: () => void
  /** Rail page header sizing: a ghost icon like the other pages' "…". */
  railPage?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('auto.components.settings.PluginSettingsMenu.label', 'Plugin settings')
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant={railPage ? 'ghost' : 'outline'}
              size={railPage ? 'icon-toolbar' : 'icon-sm'}
              aria-label={label}
            >
              <Ellipsis className={railPage ? 'size-4' : undefined} />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side={railPage ? 'bottom' : 'top'} sideOffset={railPage ? 6 : 4}>
          {label}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuItem onSelect={onDevelopment}>
          <FolderCog />
          {t('auto.components.settings.PluginSettingsMenu.development', 'Development folders…')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function PluginsHeaderActions({
  onAdd,
  ...menu
}: React.ComponentProps<typeof PluginSettingsMenu> & {
  onAdd: (kind: 'local-path') => void
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-1.5">
      <PluginAddMenu disabled={!menu.featureEnabled} onChoose={onAdd} railPage={menu.railPage} />
      <PluginSettingsMenu {...menu} />
    </div>
  )
}
