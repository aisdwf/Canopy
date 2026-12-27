import { useContext } from 'react'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { previewContext } from '../../terminal/workbench/preview-context'
import { ContextInspector } from './ContextInspector'
import { SessionContextInspector, OpenContextInspector } from './SessionContextInspector'
import { NativeChatContextUsageRing } from './NativeChatContextUsageRing'

function Trigger() {
  const open = useContext(OpenContextInspector)
  return <NativeChatContextUsageRing usage={previewContext.usage!} onInspect={open} />
}

export const details = defineFixture({
  width: 720,
  render: () => (
    <div className="h-[820px] bg-background p-4">
      <SessionContextInspector
        sessionKey="fixture"
        visible
        rows={[]}
        floor={0}
        request={previewContext}
        usage={{ ...previewContext.usage!, categories: [] }}
      >
        <Trigger />
      </SessionContextInspector>
    </div>
  ),
  interact: async (frame) => {
    await setRendererUiLanguage('zh')
    frame.querySelector<HTMLButtonElement>('button[data-native-chat-context-usage]')?.click()
    await new Promise(requestAnimationFrame)
    document.querySelector<HTMLButtonElement>('[data-slot="collapsible-trigger"]')?.click()
    await new Promise(requestAnimationFrame)
    document.querySelector<HTMLButtonElement>('[data-slot="collapsible-content"] button')?.click()
  }
})

export const narrow = defineFixture({
  width: 320,
  render: () => (
    <div className="bg-background p-4">
      <ContextInspector data={previewContext} />
    </div>
  ),
  interact: async () => {
    await setRendererUiLanguage('zh')
  }
})
