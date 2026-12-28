import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { createProjectGroup } from '../../../../../../shared/project/groups/project-groups'
import { ProjectGroupContextSection } from './ProjectGroupContextSection'

const group = {
  ...createProjectGroup({ name: 'Atlas', createdFrom: 'manual', tabOrder: 0 }),
  id: 'atlas',
  description: 'Customer portal, API and shared contracts.'
}
export const collaboration = defineFixture({
  width: 660,
  store: {
    projectGroups: [group],
    repos: ['web', 'api', 'contracts'].map((name, index) => ({
      id: name,
      path: `/dev/atlas/${name}`,
      displayName: name,
      badgeColor: '',
      addedAt: index,
      projectGroupId: group.id
    }))
  },
  render: () => (
    <div className="settings-view-shell space-y-7 p-4">
      <ProjectGroupContextSection group={group} />
    </div>
  )
})
