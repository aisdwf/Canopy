import { blobToBase64 } from '@/lib/clipboard/images/image-blob-png'
import { chatImageAccess } from '@/lib/files/access/local-file-access'
import { loadLocalImageAbsolutePath } from '@/components/editor/document-images/useLocalImageSrc'
import { captureRuntimeTargetPairing } from '@/runtime/rpc/environment-revisions/runtime-target-pairing'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  AGENT_IMAGE_MAX_BYTES,
  assertClipboardImageByteLengthWithinLimit
} from '../../../../../shared/clipboard/clipboard-image'
import { isAgentSessionAttachmentStorePath } from '../../../../../shared/agent-session/agent-session-attachments'
import {
  isNativeChatStagedFileInScope,
  isNativeChatStagedUploadPath
} from '../drafts/native-chat-draft-attachment-staging'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { NativeChatComposerImageAttachment } from '../attachments/chips/native-chat-image-attachment'
import { readImageBlob } from '../media/images/native-chat-image-copy'

export async function readHarnessImages(
  attachments: readonly NativeChatComposerImageAttachment[],
  sessionId: string,
  target: RuntimeClientTarget
): Promise<string[]> {
  const scope = chatPaneKey(sessionId)
  const pairing = captureRuntimeTargetPairing(target)
  const images: string[] = []
  let total = 0
  for (const { path, connectionId, pending, unavailableName } of attachments) {
    if (pending || unavailableName || !path) {
      throw new Error('Attach the image again before sending.')
    }
    const staged = isNativeChatStagedFileInScope(scope, path)
    if (!staged && isNativeChatStagedUploadPath(path)) {
      throw new Error('Attach the image to this session before sending.')
    }
    const remote =
      target.kind === 'environment' && isAgentSessionAttachmentStorePath(path) && !staged
    const context = remote
      ? {
          target: pairing.target,
          expectedEnvironmentPairingRevision: pairing.revision,
          worktreeId: null,
          worktreePath: null
        }
      : undefined
    const src = await loadLocalImageAbsolutePath(path, connectionId, context, chatImageAccess())
    if (!src) {
      throw new Error('Could not read the attached image.')
    }
    const blob = await readImageBlob(src)
    if (!/^image\/(png|jpeg|webp|gif)$/.test(blob.type) || blob.size > AGENT_IMAGE_MAX_BYTES) {
      throw new Error('Unsupported image type or size.')
    }
    total += blob.size
    assertClipboardImageByteLengthWithinLimit(total)
    images.push(`data:${blob.type};base64,${await blobToBase64(blob)}`)
  }
  pairing.assertCurrent()
  return images
}
