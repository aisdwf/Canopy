import { afterEach, expect, it, vi } from 'vitest'
import { OrcaRuntimeService } from '../../orca-runtime'
import { hostBotAgentChoices, hostOffersNewChatAgent } from './bots-agent-choices'

vi.mock('../../../preflight/workspace-agent-detection', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  detectAgentsOnHost: vi.fn(async () => [])
}))

afterEach(() => {
  vi.restoreAllMocks()
})

it('offers a configured CLI with native chat while omitting other detected agents', async () => {
  const runtime = new OrcaRuntimeService()
  vi.spyOn(runtime, 'requireStore').mockReturnValue(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only launch settings are read.
    {
      getSettings: () => ({
        agentDefaultSurface: 'terminal',
        disabledTuiAgents: [],
        agentCmdOverrides: { dsh: 'dsh' }
      })
    } as never
  )
  vi.spyOn(runtime, 'subscribeStructuredAgentAvailability').mockImplementation((read) => {
    read([
      { agent: 'hermes', state: 'available', chatProgram: 'available' },
      { agent: 'dsh', state: 'available', chatProgram: 'available' },
      { agent: 'copilot', state: 'available', chatProgram: 'installable' },
      { agent: 'grok', state: 'refused', reason: 'too-old', chatProgram: 'available' }
    ])
    return () => {}
  })

  const choices = await hostBotAgentChoices(runtime)
  expect(choices.agents).toEqual(['dsh'])
  expect(choices.defaultAgent).toBe('dsh')
  expect(choices.newChatAgents).toEqual([{ agent: 'dsh' }])
  expect(choices.unavailable.dsh).toBeUndefined()
  expect(choices.unavailable.copilot).toBe('not-installed')
  expect(await hostOffersNewChatAgent(runtime, 'dsh')).toBe(true)
  expect(await hostOffersNewChatAgent(runtime, 'copilot')).toBe(false)
})
