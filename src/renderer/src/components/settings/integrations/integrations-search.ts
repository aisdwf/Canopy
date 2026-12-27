import { translate } from '@/i18n/i18n'
import { searchKeywords } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import {
  JIRA_INTEGRATION_SECTION_ID,
  LINEAR_INTEGRATION_SECTION_ID
} from '../../integrations/task-trackers/task-provider-integration-section-ids'

// Provider rows carry these ids so search results can scroll to and highlight them.
export const INTEGRATION_SETTING_TARGET_IDS = {
  github: 'integrations-github',
  gitlab: 'integrations-gitlab',
  bitbucket: 'integrations-bitbucket',
  azuredevops: 'integrations-azure-devops',
  gitea: 'integrations-gitea',
  jira: JIRA_INTEGRATION_SECTION_ID,
  linear: LINEAR_INTEGRATION_SECTION_ID
} as const

export const getIntegrationsPaneSearchEntries = createLocalizedCatalog(() => [
  {
    targetSectionId: INTEGRATION_SETTING_TARGET_IDS.gitea,
    title: translate(
      'auto.components.settings.integrations.search.86a08aa60c',
      'Gitea integration'
    ),
    description: translate(
      'auto.components.settings.integrations.search.d0d019dc29',
      'Gitea authentication via API token environment variables.'
    ),
    keywords: searchKeywords([
      ['auto.components.settings.integrations.search.129fc59aa8', 'gitea'],
      ['auto.components.settings.integrations.search.33180e8c10', 'self-hosted'],
      ['auto.components.settings.integrations.search.c450244ad7', 'integration'],
      ['auto.components.settings.integrations.search.8c568d761c', 'pull request'],
      ['auto.components.settings.integrations.search.2ec2bd328c', 'api token']
    ])
  }
])
