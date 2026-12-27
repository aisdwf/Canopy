import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'

export const LazyTabBarNewTabMenuContent = lazyWithPreload(
  () =>
    import('./TabBarNewTabMenuContent').then((module) => ({
      default: module.TabBarNewTabMenuContent
    })),
  { reloadKey: 'tab-bar-new-tab-menu-content' }
)
