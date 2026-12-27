import { useEffect, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'

export function useStatusBarController() {
  const statusBarVisible = useAppStoreKey('statusBarVisible')
  const statusBarItems = useAppStoreKey('statusBarItems')
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPoint, setMenuPoint] = useState({ x: 0, y: 0 })
  useEffect(() => {
    if (!menuOpen) {
      return
    }
    const closeMenu = (): void => setMenuOpen(false)
    window.addEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
    return () => window.removeEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
  }, [menuOpen])

  if (!statusBarVisible) {
    return null
  }
  return {
    menuOpen,
    menuPoint,
    setMenuOpen,
    setMenuPoint,
    statusBarItems,
    recordFeatureInteraction: appStoreActions.recordFeatureInteraction,
    toggleStatusBarItem: appStoreActions.toggleStatusBarItem,
    showSsh: statusBarItems.includes('ssh'),
    showResourceUsage: statusBarItems.includes('resource-usage'),
    showPorts: statusBarItems.includes('ports'),
    showGitBlame: statusBarItems.includes('git-blame')
  }
}

export type StatusBarController = NonNullable<ReturnType<typeof useStatusBarController>>
