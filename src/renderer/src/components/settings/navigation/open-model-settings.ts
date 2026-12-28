import { appStoreActions } from '@/store/actions'

export function openModelSettings(): void {
  appStoreActions.openSettingsTarget({ pane: 'models', repoId: null })
  appStoreActions.openSettingsPage()
}
