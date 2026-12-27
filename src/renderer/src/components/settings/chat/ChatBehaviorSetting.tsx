import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { useStructuredAgentSessionHostQueuesMessages } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { NativeChatIdleStopSetting } from './NativeChatIdleStopSetting'
import { NativeChatSendShortcutSetting } from './NativeChatSendShortcutSetting'
import { getNativeChatSendShortcutLabel } from '@/lib/keyboard/native-chat-send-shortcut-label'
import { nativeChatSendShortcut } from '../../../../../shared/native-chat/input/composer/native-chat-send-shortcut'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { nativeChatQueueFollowUps } from '../../../../../shared/native-chat/input/composer/native-chat-follow-up-behavior'
import {
  nativeChatMarksNewMessages,
  nativeChatScrollsToLatestOnSend
} from '../../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { getChatBehaviorEntriesByKey, getChatBehaviorTitle } from './chat-behavior-search'
import { matchesSettingsSearch } from '../search/settings-search'

// Edit this machine’s runtime; older paired hosts ignore queueing and send follow-ups immediately.
const STRUCTURED_CHAT_HOST: RuntimeClientTarget = { kind: 'local' }

type ChatBehaviorSettingProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  /** The host picked in Settings; host-run switches read and write it. */
  hostScope: SettingsHostScope
  forceVisible?: boolean
}

export function ChatBehaviorSetting({
  settings,
  updateSettings,
  hostScope,
  forceVisible = false
}: ChatBehaviorSettingProps): React.JSX.Element | null {
  const t = useTranslate()
  const query = useAppStoreKey('settingsSearchQuery')
  // A host without the capability ignores the preference; the choice would do nothing.
  const hostQueuesMessages = useStructuredAgentSessionHostQueuesMessages(STRUCTURED_CHAT_HOST)
  const entries = getChatBehaviorEntriesByKey()
  const rows = [
    entries.resumeOnRestart,
    entries.idleStop,
    entries.sendShortcut,
    ...(hostQueuesMessages ? [entries.queueFollowUps] : []),
    entries.scrollToLatestOnSend,
    entries.markNewMessages,
    entries.linkPreviews,
    entries.composerSpellcheck,
    entries.composerMarkdown,
    entries.composerDetails
  ]
  if (!forceVisible && !matchesSettingsSearch(query, rows)) {
    return null
  }
  const resumeOnRestartEnabled = settings.nativeChatResumeWorkOnRestart === true
  const sendShortcut = nativeChatSendShortcut(settings)
  const queueFollowUps = nativeChatQueueFollowUps(settings)
  const scrollToLatestOnSend = nativeChatScrollsToLatestOnSend(settings)
  const markNewMessages = nativeChatMarksNewMessages(settings)
  const linkPreviewsEnabled = settings.nativeChatLinkPreviews !== false
  const composerSpellcheckEnabled = settings.nativeChatComposerSpellcheck !== false
  const composerMarkdownEnabled = settings.nativeChatComposerMarkdown !== false
  const composerDetailsShown = settings.nativeChatComposerDetails === true
  return (
    <SettingsGroup id="chat-behavior" title={getChatBehaviorTitle(t)}>
      <SearchableSetting
        {...entries.resumeOnRestart}
        id={entries.resumeOnRestart.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.resumeOnRestart.title}
          description={entries.resumeOnRestart.description}
          checked={resumeOnRestartEnabled}
          ariaLabel={t(
            'auto.components.settings.ExperimentalPane.nativeChat.resumeToggleLabel',
            'Toggle automatic resume after a restart'
          )}
          onChange={() =>
            updateSettings({ nativeChatResumeWorkOnRestart: !resumeOnRestartEnabled })
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.idleStop}
        id={entries.idleStop.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <NativeChatIdleStopSetting
          settings={settings}
          updateSettings={updateSettings}
          hostScope={hostScope}
          title={entries.idleStop.title}
          description={entries.idleStop.description}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.sendShortcut}
        id={entries.sendShortcut.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <NativeChatSendShortcutSetting
          settings={settings}
          updateSettings={updateSettings}
          title={entries.sendShortcut.title}
          description={entries.sendShortcut.description}
        />
      </SearchableSetting>
      {hostQueuesMessages ? (
        <SearchableSetting
          {...entries.queueFollowUps}
          id={entries.queueFollowUps.targetSectionId}
          forceVisible={forceVisible}
          className="max-w-none"
        >
          <SettingsSwitchRow
            label={entries.queueFollowUps.title}
            description={
              sendShortcut === 'enter'
                ? entries.queueFollowUps.description
                : t(
                    'components.settings.nativeChat.followUpBehaviorShortcutCopy',
                    'Hold messages and images until the turn ends. {{shortcut}} reverses this for one message. With an empty box, it sends the first queued message now.',
                    { shortcut: getNativeChatSendShortcutLabel(sendShortcut, 'alternate') }
                  )
            }
            checked={queueFollowUps}
            ariaLabel={entries.queueFollowUps.title}
            onChange={() => updateSettings({ nativeChatQueueFollowUps: !queueFollowUps })}
          />
        </SearchableSetting>
      ) : null}
      <SearchableSetting
        {...entries.scrollToLatestOnSend}
        id={entries.scrollToLatestOnSend.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.scrollToLatestOnSend.title}
          description={entries.scrollToLatestOnSend.description}
          checked={scrollToLatestOnSend}
          ariaLabel={entries.scrollToLatestOnSend.title}
          onChange={() => updateSettings({ nativeChatScrollToLatestOnSend: !scrollToLatestOnSend })}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.markNewMessages}
        id={entries.markNewMessages.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.markNewMessages.title}
          description={entries.markNewMessages.description}
          checked={markNewMessages}
          ariaLabel={entries.markNewMessages.title}
          onChange={() => updateSettings({ nativeChatMarkNewMessages: !markNewMessages })}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.linkPreviews}
        id={entries.linkPreviews.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.linkPreviews.title}
          description={entries.linkPreviews.description}
          checked={linkPreviewsEnabled}
          ariaLabel={t(
            'components.settings.nativeChat.linkPreviewsToggleLabel',
            'Toggle link previews'
          )}
          onChange={() => updateSettings({ nativeChatLinkPreviews: !linkPreviewsEnabled })}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.composerSpellcheck}
        id={entries.composerSpellcheck.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.composerSpellcheck.title}
          description={entries.composerSpellcheck.description}
          checked={composerSpellcheckEnabled}
          ariaLabel={entries.composerSpellcheck.title}
          onChange={() =>
            updateSettings({ nativeChatComposerSpellcheck: !composerSpellcheckEnabled })
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.composerMarkdown}
        id={entries.composerMarkdown.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.composerMarkdown.title}
          description={entries.composerMarkdown.description}
          checked={composerMarkdownEnabled}
          ariaLabel={entries.composerMarkdown.title}
          onChange={() => updateSettings({ nativeChatComposerMarkdown: !composerMarkdownEnabled })}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.composerDetails}
        id={entries.composerDetails.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.composerDetails.title}
          checked={composerDetailsShown}
          onChange={() => updateSettings({ nativeChatComposerDetails: !composerDetailsShown })}
        />
      </SearchableSetting>
    </SettingsGroup>
  )
}
