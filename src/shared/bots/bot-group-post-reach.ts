import { stripSentImagePromptMarkers } from '../native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import { BotFailureError } from './bot-failure-copy'
import { botGroupCompactCommand } from './bot-group-compact-command'
import { type botGroupAudience, botGroupRecipients, roomMentions } from './bot-group-mentions'

/** Who a sent post reaches, and the command it is. */
export function botGroupPostReach(
  text: string,
  images: number,
  group: Parameters<typeof botGroupAudience>[1],
  bots: Parameters<typeof botGroupAudience>[2]
): {
  audience: string[]
  smartReply?: true
  command?: NonNullable<ReturnType<typeof botGroupCompactCommand>>['command']
} {
  // An image needs an agent to look at it, so that post stays a message.
  const mentions = roomMentions(stripSentImagePromptMarkers(text, images), group, bots)
  const compact = images === 0 ? botGroupCompactCommand(text, mentions) : null
  const { audience, smartReply } = botGroupRecipients(
    compact ? mentions.filter((mention) => mention.start < compact.at) : mentions,
    group
  )
  if (compact && audience.length === 0) {
    throw new BotFailureError('groupReplierNotMember')
  }
  return compact
    ? { audience, command: compact.command }
    : { audience, ...(smartReply ? { smartReply } : {}) }
}
