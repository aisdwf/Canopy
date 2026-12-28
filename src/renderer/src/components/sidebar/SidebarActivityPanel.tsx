import { useState } from 'react'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import SidebarHeader from './chrome/SidebarHeader'
import { SidebarActivityBody } from './sidebar-activity-body'

export function SidebarActivityPanel() {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const [count, setCount] = useState<HTMLSpanElement | null>(null)
  const [query, setQuery] = useState('')
  const readFilter = useAppStoreKey('agentsReadFilter')
  const groupBy = useAppStoreKey('agentsGroupBy')
  return (
    <>
      <SidebarHeader
        activityInbox
        activityOptionsTarget={setActions}
        activityCountTarget={setCount}
        onWorkspaceBoardMenuOpenChange={() => {}}
      />
      <SidebarActivityBody
        inbox
        active
        optionsTarget={actions}
        countTarget={count}
        query={query}
        setQuery={setQuery}
        groupBy={groupBy}
        setGroupBy={appStoreActions.setAgentsGroupBy}
        readFilter={readFilter}
        setReadFilter={appStoreActions.setAgentsReadFilter}
      />
    </>
  )
}
