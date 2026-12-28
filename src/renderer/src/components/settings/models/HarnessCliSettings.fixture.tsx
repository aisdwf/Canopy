import { defineFixture } from '../../../component-fixtures/component-fixture'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { HarnessCliSettings } from './HarnessCliSettings'

export const local = defineFixture({
  width: 640,
  render: () => (
    <HarnessCliSettings
      model={{
        settingsHostScope: LOCAL_SETTINGS_HOST_SCOPE,
        runtimeEnvironments: [],
        setSettingsHostChoice: () => {}
      }}
    />
  )
})
