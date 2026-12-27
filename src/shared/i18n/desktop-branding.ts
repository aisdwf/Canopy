import { APP_NAME } from '../app-lifecycle/identity/app-identity'
import { isCatalogObject } from './i18n-catalog-object'

// Apply to built-in copy before interpolation so project names, paths and issue text stay verbatim.
export function brandDesktopCopy(copy: string): string {
  if (copy === 'ORCA') {
    return APP_NAME
  }
  if (!copy.includes('Orca')) {
    return copy
  }
  return copy
    .replace(/\b([Aa])n Orca\b/g, '$1 Orca')
    .replace(/\b([Dd]|[Qq]u)['’]Orca\b/g, '$1e Orca')
    .replace(/(?<![a-zA-Z0-9_/\\])Orca(?![a-zA-Z0-9_/\\])/g, APP_NAME)
}

export function brandDesktopCatalog(catalog: Record<string, unknown>): Record<string, unknown> {
  const branded: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(catalog)) {
    if (typeof value === 'string') {
      branded[key] = brandDesktopCopy(value)
    } else if (isCatalogObject(value)) {
      branded[key] = brandDesktopCatalog(value)
    } else {
      branded[key] = value
    }
  }
  return branded
}
