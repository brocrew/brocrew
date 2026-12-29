import type { SentFile } from './attachment-contracts'
import type { ChosenAttachment, DroppedPathVerdict } from './runtime-ipc'
import type { DictationClient } from './dictation'
import type { VoiceBridge } from './voice'

/** Mounted composer operations; file resolution must remain synchronous during a gesture. */
export interface ClientComposerApi {
  chooseAttachment(input?: { cwd?: string }): Promise<ChosenAttachment>
  pathForDroppedFile(file: File): string
  /**
   * Hands attachments to the Mac: paths on its disk, or files as their contents from a client
   * without that disk, which the Mac saves first. Verdicts come back paths first, then files.
   */
  handDroppedPaths(input: {
    paths: string[]
    files?: SentFile[]
    cwd?: string
  }): Promise<DroppedPathVerdict[]>
  /**
   * The desktop reads the picture from the clipboard; a client without that clipboard sends
   * `picture`, which the paste carried. A refusal's `summary` is shown as the message itself;
   * without one it is under Details.
   */
  pasteImage(
    input?: { cwd?: string },
    picture?: File,
  ): Promise<DroppedPathVerdict & { summary?: string }>
  readonly voice: VoiceBridge
  /** Dictation through a plugin, only where the window can record for one. */
  readonly dictation?: DictationClient
}
